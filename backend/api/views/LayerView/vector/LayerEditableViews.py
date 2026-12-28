
from types import SimpleNamespace

from django.db import transaction
from rest_framework.exceptions import APIException

from api.geoserver import GeoServer
from api.importer import import_into_layer


def ensure_editable_layer(layer):
    """
    Create a managed PostGIS copy for a WFS layer the first time
    it needs editing. Existing copies are never recreated.
    """
    if layer.table_name:
        return layer

    publication = layer.publication or {}
    if publication.get("kind") != "wfs":
        raise APIException("This layer does not have an editable WFS source.")

    try:
        service = GeoServer()
        first_page = service.features(
            publication,
            count=500,
            start=0,
        )

        source_features = first_page.get("features", [])
        total = first_page.get("totalFeatures")

        if total is None:
            total = len(source_features)

        features = list(source_features)
        while len(features) < total:
            page = service.features(
                publication,
                count=500,
                start=len(features),
            )
            page_features = page.get("features", [])
            if not page_features:
                break
            features.extend(page_features)

        if len(features) != total:
            raise ValueError(
                f"Could not retrieve all features. Expected {total}, received {len(features)}."
            )

        parsed_features = []
        for item in features:
            geometry = item.get("geometry")
            if not geometry:
                raise ValueError("A source feature has no geometry.")

            properties = item.get("properties") or {}
            parsed_features.append((geometry, properties))

        parsed = SimpleNamespace(
            geometry_type=layer.geometry_type,
            source_crs="EPSG:4326",
            fields=layer.field_names,
            field_schema=layer.field_schema,
            features=parsed_features,
            bbox=layer.bbox,
            sample=[properties for _, properties in parsed_features[:3]],
        )

        with transaction.atomic():
            # Recheck in case another request created the table meanwhile.
            layer.refresh_from_db()
            if layer.table_name:
                return layer

            return import_into_layer(parsed, layer)

    except Exception as exc:
        raise APIException(
            f"Could not prepare this layer for editing: {exc}"
        ) from exc
