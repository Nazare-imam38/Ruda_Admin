
import logging
import math

from django.shortcuts import get_object_or_404

from rest_framework.response import Response
from rest_framework.views import APIView

from api.geoserver import GeoServer, PublishError
from api.models import Layer
from api.physical_tables import (
    get_geojson_rows,
    get_attribute_rows,
    count_attribute_rows,
)

from api.views.common import error, MAX_MAP_FEATURES, cql_literal

logger = logging.getLogger(__name__)

class FeaturesView(APIView):
    def get(self, request, layer_id):
        layer = get_object_or_404(Layer, pk=layer_id)

        if not layer.table_name and not layer.publication:
            return error(
                "Layer table has not been created. Run python manage.py migrate.",
                409,
            )

        bbox_value = request.query_params.get("bbox")
        bbox = None

        if bbox_value:
            try:
                bbox = [float(n) for n in bbox_value.split(",")]

                if len(bbox) != 4 or any(
                    not math.isfinite(n) for n in bbox
                ):
                    raise ValueError()

                minx, miny, maxx, maxy = bbox

                if not (
                    -180 <= minx <= maxx <= 180
                    and -90 <= miny <= maxy <= 90
                ):
                    raise ValueError()

            except (ValueError, TypeError):
                return error(
                    "bbox must be minLon,minLat,maxLon,maxLat in EPSG:4326."
                )

        filter_field = request.query_params.get("filter_field")
        filter_values = request.query_params.getlist("filter_value")
        if filter_field and filter_field not in layer.field_names:
            return error("Filter field is not available in this layer.")
        match_field = request.query_params.get("match_field")
        match_value = request.query_params.get("match_value")
        if match_field and match_field not in layer.field_names:
            return error("Match field is not available in this layer.")
        cql_filter = None
        cql_parts = []
        if filter_field and filter_values:
            try:
                quoted_values = ", ".join(
                    cql_literal(layer, filter_field, value)
                    for value in filter_values
                )
            except ValueError as exc:
                return error(exc)
            cql_parts.append(f"{filter_field} IN ({quoted_values})")
        if match_field and match_value is not None:
            try:
                match_literal = cql_literal(layer, match_field, match_value)
            except ValueError as exc:
                return error(exc)
            cql_parts.append(f"{match_field} = {match_literal}")
        if cql_parts:
            cql_filter = " AND ".join(cql_parts)

        publication = layer.publication or {}
        if publication.get("kind") == "wms":
            return error("Raster layers use the WMS tile endpoint.")

        if not layer.table_name and publication.get("kind") == "wfs":
            filtered_fallback = False
            source_count = None
            try:
                result = GeoServer().features(
                    publication,
                    bbox=bbox,
                    count=MAX_MAP_FEATURES,
                    cql_filter=cql_filter,
                )

                features = result["features"]
                count = result.get(
                    "numberMatched",
                    result.get("totalFeatures"),
                )

            except PublishError as exc:
                # Some GeoServer layers fail on ECQL filters even though the
                # same WFS request without CQL works. Retry the current map
                # extent and apply the exact attribute filter here so the map
                # can still draw the selected Mauza/Khasra boundary.
                if not (cql_filter and ((filter_field and filter_values) or match_field)):
                    return error(exc, 502)
                logger.warning(
                    "Filtered WFS request failed; retrying with API-side result filtering: layer_id=%s",
                    layer.pk,
                )
                try:
                    result = GeoServer().features(
                        publication,
                        bbox=bbox,
                        count=MAX_MAP_FEATURES,
                    )
                except PublishError as fallback_exc:
                    return error(fallback_exc, 502)

                source_features = result["features"]
                source_count = result.get(
                    "numberMatched",
                    result.get("totalFeatures"),
                )
                wanted = {str(value).casefold() for value in filter_values}
                features = []
                for feature in source_features:
                    properties = feature.get("properties") or {}
                    def property_value(field_name):
                        value = properties.get(field_name)
                        if value is None:
                            value = next(
                                (item for key, item in properties.items()
                                 if str(key).casefold() == field_name.casefold()),
                                None,
                            )
                        return value

                    if filter_field and filter_values:
                        value = property_value(filter_field)
                        if value is None or str(value).casefold() not in wanted:
                            continue
                    if match_field and match_value is not None:
                        value = property_value(match_field)
                        if value is None or str(value).casefold() != str(match_value).casefold():
                            continue
                    features.append(feature)
                filtered_fallback = True
                count = len(features)

            total = (
                len(features)
                if filtered_fallback
                else (
                    int(count)
                    if str(count).isdigit()
                    else len(features)
                )
            )

            return Response({
                "type": "FeatureCollection",
                "features": features,
                "meta": {
                    "total_matching": total,
                    "returned": len(features),
                    "truncated": (
                        (
                            len(source_features) >= MAX_MAP_FEATURES
                            and str(source_count).isdigit()
                            and int(source_count) > len(source_features)
                        )
                        if filtered_fallback
                        else (
                            total > len(features)
                            or len(features) >= MAX_MAP_FEATURES
                        )
                    ),
                    "service": "WFS",
                },
            })

        total, features = get_geojson_rows(
            layer,
            bbox,
            MAX_MAP_FEATURES,
            filter_field,
            filter_values,
            match_field,
            match_value,
        )

        return Response({
            "type": "FeatureCollection",
            "features": features,
            "meta": {
                "total_matching": total,
                "returned": len(features),
                "truncated": total > MAX_MAP_FEATURES,
                "table_name": layer.table_name,
            },
        })



class AttributesView(APIView):
    def get(self, request, layer_id):
        layer = get_object_or_404(Layer, pk=layer_id)

        if not layer.table_name and not layer.publication:
            return error(
                "Layer table has not been created. Run python manage.py migrate.",
                409,
            )

        try:
            page = int(request.query_params.get("page", "1"))
            page_size = int(request.query_params.get("page_size", "25"))
        except ValueError:
            return error("Page and page_size must be integers.")

        if page < 1 or not 1 <= page_size <= 200:
            return error("Page must be positive and page_size must be 1-200.")

        if not layer.show_attributes:
            return Response({
                "fields": [],
                "rows": [],
                "count": layer.feature_count,
                "page": page,
                "page_size": page_size,
                "total_pages": 0,
                "disabled": True,
            })

        fields = [
            field
            for field in layer.attribute_fields
            if field in layer.field_names
        ]
        publication = layer.publication or {}
        filter_field = request.query_params.get("filter_field")
        filter_values = request.query_params.getlist("filter_value")
        search_term = request.query_params.get("search", "").strip()
        if filter_field and filter_field not in fields:
            return error("Filter field is not available in this layer.")
        cql_parts = []
        if filter_field and filter_values:
            try:
                quoted_values = ", ".join(
                    cql_literal(layer, filter_field, value)
                    for value in filter_values
                )
            except ValueError as exc:
                return error(exc)
            cql_parts.append(f"{filter_field} IN ({quoted_values})")
        search_fields = []
        if search_term:
            schema_by_name = {
                item.get("name"): str(item.get("type", "")).upper()
                for item in layer.field_schema
            }
            search_fields = [
                field for field in fields
                if schema_by_name.get(field) in ("C", "CHAR", "CHARACTER", "STRING", "TEXT")
            ] or fields
            escaped_search = (
                search_term.replace("\\", "\\\\")
                .replace("'", "''")
                .replace("%", "\\%")
                .replace("_", "\\_")
            )
            cql_parts.append("(" + " OR ".join(
                f"{field} ILIKE '%{escaped_search}%'" for field in search_fields
            ) + ")")
        cql_filter = " AND ".join(cql_parts) if cql_parts else None

        # Read WFS attributes directly by page. Building a local editable copy
        # here forced the first table open to download every feature.
        if not layer.table_name and publication.get("kind") == "wfs":
            try:
                result = GeoServer().features(
                    publication,
                    count=page_size,
                    start=(page - 1) * page_size,
                    cql_filter=cql_filter,
                )
            except PublishError as exc:
                return error(exc, 502)

            features = result.get("features", [])
            raw_count = result.get("numberMatched", result.get("totalFeatures"))
            try:
                count = int(raw_count)
            except (TypeError, ValueError):
                count = len(features) if cql_filter else layer.feature_count

            rows = []
            for index, feature in enumerate(features):
                properties = feature.get("properties") or {}
                rows.append({
                    "id": properties.get("gid") or feature.get("id"),
                    "_row_id": feature.get("id") or f"{page}-{index}",
                    **{field: properties.get(field) for field in fields},
                })

            return Response({
                "fields": fields,
                "rows": rows,
                "count": count,
                "page": page,
                "page_size": page_size,
                "total_pages": math.ceil(count / page_size) if count else 0,
                "disabled": False,
                "read_only": True,
            })

        if not filter_field:
            filter_values = []

        count = count_attribute_rows(
            layer,
            filter_field,
            filter_values,
            search_term,
            search_fields,
        ) if (filter_field and filter_values) or search_term else layer.feature_count

        records = get_attribute_rows(
            layer,
            fields,
            (page - 1) * page_size,
            page_size,
            filter_field,
            filter_values,
            search_term,
            search_fields,
        )

        return Response({
            "fields": fields,
            "rows": records,
            "count": count,
            "page": page,
            "page_size": page_size,
            "total_pages": (
                math.ceil(count / page_size)
                if count
                else 0
            ),
            "disabled": False,
        })
