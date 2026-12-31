
import hashlib

from django.core.cache import cache
from django.db import connection, transaction
from django.shortcuts import get_object_or_404

from rest_framework.response import Response
from rest_framework.views import APIView

from api.geoserver import GeoServer, PublishError
from api.models import Layer, Feature
from api.physical_tables import (
    full_table,
    quote,
    adapt_value,
    column_type,
)
from api.views.LayerView.vector.LayerEditableViews import ensure_editable_layer

from api.views.common import cql_literal, error


def get_editable_layer(layer_id):
    layer = get_object_or_404(Layer, pk=layer_id)

    if not layer.table_name:
        if (layer.publication or {}).get("kind") == "wfs":
            try:
                layer = ensure_editable_layer(layer)
            except Exception as exc:
                return None, error(f"Could not prepare this WFS layer for editing: {exc}", 502)
        else:
            return None, error(
                "This layer does not have a managed PostGIS table and cannot be edited.",
                409,
            )

    return layer, None


class FeatureBulkUpdateView(APIView):
    def post(self, request, layer_id):
        layer = get_object_or_404(Layer, pk=layer_id)
        match_field = request.data.get("match_field")
        update_field = request.data.get("update_field")
        if match_field not in layer.field_names or update_field not in layer.field_names:
            return error("Choose valid columns for matching and updating.")

        match_schema = get_field_schema(layer, match_field)
        update_schema = get_field_schema(layer, update_field)
        if not match_schema or not update_schema:
            return error("The selected column schema is unavailable.")

        try:
            match_value = adapt_value(request.data.get("match_value"), column_type(match_schema))
            update_value = adapt_value(request.data.get("update_value"), column_type(update_schema))
        except (TypeError, ValueError, OverflowError):
            return error("A value is invalid for its selected column.")

        preview = bool(request.data.get("preview", False))
        if preview and not layer.table_name and (layer.publication or {}).get("kind") == "wfs":
            try:
                result = GeoServer().features(
                    layer.publication,
                    count=1,
                    cql_filter=f"{match_field} = {cql_literal(layer, match_field, match_value)}",
                )
                count = result.get("numberMatched", result.get("totalFeatures"))
                return Response({"matched": int(count)})
            except (PublishError, TypeError, ValueError) as exc:
                return error(f"Could not count matching WFS records: {exc}", 502)

        if not preview and not layer.table_name and (layer.publication or {}).get("kind") == "wfs":
            try:
                updated = GeoServer().update_features(
                    layer.publication,
                    match_field,
                    match_value,
                    update_field,
                    update_value,
                )
                layer.save(update_fields=["updated_at"])
                return Response({"matched": updated, "updated": updated})
            except PublishError as exc:
                return error(f"GeoServer could not update the matching records: {exc}", 502)

        layer, response = get_editable_layer(layer_id)
        if response:
            return response

        match_column = quote(layer.column_map[match_field])
        update_column = quote(layer.column_map[update_field])

        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute(
                        f"SELECT COUNT(*) FROM {full_table(layer.table_name)} WHERE {match_column} IS NOT DISTINCT FROM %s",
                        [match_value],
                    )
                    matched = cursor.fetchone()[0]
                    if preview:
                        return Response({"matched": matched})
                    if not matched:
                        return error("No records matched that value.", 404)

                    cursor.execute(
                        f"UPDATE {full_table(layer.table_name)} SET {update_column} = %s WHERE {match_column} IS NOT DISTINCT FROM %s",
                        [update_value, match_value],
                    )
                    updated = cursor.rowcount

                layer.save(update_fields=["updated_at"])

            return Response({"matched": matched, "updated": updated})
        except Exception:
            return error("Unable to update the matching records.", 500)


class FeatureDistinctValuesView(APIView):
    def get(self, request, layer_id):
        layer = get_object_or_404(Layer, pk=layer_id)
        field = request.query_params.get("field", "")
        if field not in layer.field_names:
            return error("Choose a valid attribute column.")
        filter_field = request.query_params.get("filter_field")
        filter_values = request.query_params.getlist("filter_value")
        if filter_field and filter_field not in layer.field_names:
            return error("Choose a valid relationship column.")
        if filter_field and not filter_values:
            return Response({"values": []})

        cache_material = "|".join([
            str(layer.pk),
            str(layer.updated_at.timestamp()),
            field,
            filter_field or "",
            *sorted(str(value) for value in filter_values),
        ])
        cache_key = "layer-distinct:" + hashlib.sha1(
            cache_material.encode("utf-8")
        ).hexdigest()
        cached_values = cache.get(cache_key)
        if cached_values is not None:
            return Response({"values": cached_values})

        values = set()
        if layer.table_name:
            column = quote(layer.column_map[field])
            where = f"{column} IS NOT NULL AND CAST({column} AS text) <> ''"
            params = []
            if filter_field:
                where += f" AND CAST({quote(layer.column_map[filter_field])} AS text) = ANY(%s)"
                params.append([str(value) for value in filter_values])
            with connection.cursor() as cursor:
                cursor.execute(
                    f"SELECT DISTINCT CAST({column} AS text) FROM {full_table(layer.table_name)} "
                    f"WHERE {where} ORDER BY 1 LIMIT 1000",
                    params,
                )
                values.update(row[0] for row in cursor.fetchall())
        elif (layer.publication or {}).get("kind") == "wfs":
            service = GeoServer()
            cql_filter = None
            if filter_field:
                try:
                    quoted = ", ".join(
                        cql_literal(layer, filter_field, value)
                        for value in filter_values
                    )
                except ValueError as exc:
                    return error(exc)
                cql_filter = f"{filter_field} IN ({quoted})"

            # Return only the requested columns, in one large paged request
            # where possible. Geometry-free WFS pages are much smaller than
            # feature requests, and caching avoids rescanning the same lookup.
            page_size = max(1, min(layer.feature_count or 5000, 50000))

            def collect_pages(use_cql):
                start = 0
                total = None
                wanted = {str(value).casefold() for value in filter_values}
                property_name = field
                if filter_field and not use_cql:
                    property_name = f"{field},{filter_field}"
                while total is None or start < total:
                    page = service.features(
                        layer.publication,
                        count=page_size,
                        start=start,
                        property_name=property_name,
                        cql_filter=cql_filter if use_cql else None,
                    )
                    features = page.get("features", [])
                    for feature in features:
                        properties = feature.get("properties") or {}
                        if filter_field and not use_cql:
                            related = properties.get(filter_field)
                            if related is None:
                                related = next(
                                    (value for key, value in properties.items()
                                     if str(key).casefold() == filter_field.casefold()),
                                    None,
                                )
                            if related is None or str(related).casefold() not in wanted:
                                continue
                        value = properties.get(field)
                        if value is None:
                            value = next(
                                (item for key, item in properties.items()
                                 if str(key).casefold() == field.casefold()),
                                None,
                            )
                        if value is not None and str(value).strip():
                            values.add(str(value).strip())
                    matched = page.get("numberMatched", page.get("totalFeatures"))
                    try:
                        total = int(matched)
                    except (TypeError, ValueError):
                        total = layer.feature_count if len(features) >= page_size else start + len(features)
                    if not features:
                        break
                    start += len(features)

            try:
                try:
                    collect_pages(use_cql=bool(cql_filter))
                except PublishError:
                    if not cql_filter:
                        raise
                    values.clear()
                    collect_pages(use_cql=False)
            except PublishError as exc:
                return error(f"Could not load distinct values from GeoServer: {exc}", 502)
        else:
            return error("This layer has no attribute data source.", 409)

        sorted_values = sorted(values, key=lambda value: value.casefold())[:1000]
        cache.set(cache_key, sorted_values, timeout=900)
        return Response({"values": sorted_values})


def get_field_schema(layer, field_name):
    for field in layer.field_schema:
        if field.get("name") == field_name:
            return field

    return None


class FeatureUpdateView(APIView):
    def patch(self, request, layer_id, feature_id):
        layer, response = get_editable_layer(layer_id)
        if response:
            return response

        values = request.data

        if not isinstance(values, dict) or not values:
            return error("Provide at least one attribute to update.")

        updates = []

        for field_name, value in values.items():
            if field_name not in layer.field_names:
                return error(f"Unknown field: {field_name}")

            db_column = layer.column_map.get(field_name)
            if not db_column:
                return error(f"Column mapping not found for {field_name}.")

            schema = get_field_schema(layer, field_name)
            if not schema:
                return error(f"Field schema not found for {field_name}.")

            try:
                converted = adapt_value(value, column_type(schema))
            except (TypeError, ValueError, OverflowError):
                return error(f"Invalid value for field {field_name}.")

            updates.append((db_column, converted))

        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    set_clause = ", ".join(
                        f"{quote(column)} = %s"
                        for column, value in updates
                    )

                    params = [value for column, value in updates]
                    params.append(feature_id)

                    cursor.execute(
                        f"""
                        UPDATE {full_table(layer.table_name)}
                        SET {set_clause}
                        WHERE gid = %s
                        RETURNING gid
                        """,
                        params,
                    )

                    updated = cursor.fetchone()

                    if not updated:
                        return error("Feature not found.", 404)

                layer.save(update_fields=["updated_at"])

            return Response({
                "message": "Feature updated successfully.",
                "id": updated[0],
                "updated_at": layer.updated_at,
            })

        except Exception:
            return error("Unable to update feature.", 500)


class FeatureDeleteView(APIView):
    def delete(self, request, layer_id, feature_id):
        layer, response = get_editable_layer(layer_id)
        if response:
            return response

        try:
            with transaction.atomic():
                locked_layer = Layer.objects.select_for_update().get(
                    pk=layer_id
                )

                with connection.cursor() as cursor:
                    cursor.execute(
                        f"""
                        DELETE FROM {full_table(locked_layer.table_name)}
                        WHERE gid = %s
                        RETURNING source_index
                        """,
                        [feature_id],
                    )

                    deleted = cursor.fetchone()

                    if not deleted:
                        return error("Feature not found.", 404)

                # Remove the corresponding legacy Feature record, if present.
                Feature.objects.filter(
                    layer=locked_layer,
                    source_index=deleted[0],
                ).delete()

                with connection.cursor() as cursor:
                    cursor.execute(
                        f"SELECT COUNT(*) FROM {full_table(locked_layer.table_name)}"
                    )
                    locked_layer.feature_count = cursor.fetchone()[0]

                locked_layer.save(update_fields=["feature_count"])

            return Response({
                "message": "Feature deleted successfully.",
                "id": feature_id,
                "remaining_features": locked_layer.feature_count,
            })

        except Exception:
            return error("Unable to delete feature.", 500)
