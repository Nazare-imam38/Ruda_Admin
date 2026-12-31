
import math
import re
from decimal import Decimal, InvalidOperation

from rest_framework.response import Response

from api.importer import (
    ImportValidationError,
    parse_shapefile,
    MAX_ZIP_SIZE,
)


MAX_MAP_FEATURES = 50000


def error(message, status=400):
    return Response({"error": str(message)}, status=status)


def cql_literal(layer, field_name, value):
    schema = next(
        (item for item in layer.field_schema if item.get("name") == field_name),
        {},
    )
    field_type = str(schema.get("type", "")).upper()
    if field_type in ("N", "F"):
        try:
            number = Decimal(str(value))
        except (InvalidOperation, ValueError) as exc:
            raise ValueError(f"Invalid numeric filter value for {field_name}.") from exc
        if not number.is_finite():
            raise ValueError(f"Invalid numeric filter value for {field_name}.")
        return format(number, "f")
    if field_type == "L":
        return "TRUE" if str(value).strip().lower() in ("true", "t", "yes", "y", "1") else "FALSE"
    return "'" + str(value).replace("'", "''") + "'"


def read_zip(request):
    upload = request.FILES.get("file")

    if upload is None:
        raise ImportValidationError(
            "Choose a ZIP shapefile in the file field."
        )

    if not upload.name.lower().endswith(".zip"):
        raise ImportValidationError(
            "Only ZIP shapefiles are supported."
        )

    if upload.size > MAX_ZIP_SIZE:
        raise ImportValidationError(
            "ZIP must be at most 40 MB."
        )

    return parse_shapefile(upload.read(MAX_ZIP_SIZE + 1))


def read_basic_metadata(request):
    name = str(request.data.get("name", "")).strip()
    group = (
        str(request.data.get("group", "Uploaded Layers")).strip()
        or "Uploaded Layers"
    )

    project = request.data.get("project_id")

    if not (1 <= len(name) <= 120):
        raise ImportValidationError(
            "Layer name is required (1-120 characters)."
        )

    if len(group) > 80:
        raise ImportValidationError(
            "Group must be 80 characters or fewer."
        )

    if project is None or str(project).strip() == "":
        project = None
    else:
        try:
            project = int(project)
        except (ValueError, TypeError):
            raise ImportValidationError(
                "Project ID must be an integer."
            )

        if project < 1:
            raise ImportValidationError(
                "Project ID must be positive."
            )

    return name, group, project


def apply_settings(layer, data):
    editable = {
        "name",
        "group",
        "project_id",
        "relationship",
        "land_information",
        "is_visible",
        "show_labels",
        "show_popup",
        "label_field",
        "label_min_zoom",
        "label_size",
        "style",
        "show_attributes",
        "attribute_fields",
        "popup_fields",
    }

    extra = set(data) - editable
    if "relationship" in data:
            relationship = data["relationship"]

            if not isinstance(relationship, dict):
                raise ImportValidationError(
                    "Relationship must be a JSON object."
                )

            allowed_relationship_fields = {
                "parent_layer_id",
                "parent_field",
                "child_field",
                "type",
            }

            if set(relationship) - allowed_relationship_fields:
                raise ImportValidationError(
                    "Relationship contains unsupported properties."
                )

            if relationship:
                required = {
                    "parent_layer_id",
                    "parent_field",
                    "child_field",
                }

                if not required.issubset(relationship):
                    raise ImportValidationError(
                        "Parent layer, parent field and child field are required."
                    )

                parent_layer_id = str(
                    relationship["parent_layer_id"]
                ).strip()

                parent_field = str(
                    relationship["parent_field"]
                ).strip()

                child_field = str(
                    relationship["child_field"]
                ).strip()

                if not parent_layer_id or not parent_field or not child_field:
                    raise ImportValidationError(
                        "Relationship values cannot be empty."
                    )

                if child_field not in layer.field_names:
                    raise ImportValidationError(
                        "Child field does not exist in this layer."
                    )

                from api.models import Layer

                parent = Layer.objects.filter(
                    pk=parent_layer_id
                ).first()

                if not parent:
                    raise ImportValidationError(
                        "Selected parent layer does not exist."
                    )

                if parent_field not in parent.field_names:
                    raise ImportValidationError(
                        "Parent field does not exist in the selected layer."
                    )

                if parent.pk == layer.pk:
                    raise ImportValidationError(
                        "A layer cannot be its own parent."
                    )

                relationship = {
                    "parent_layer_id": str(parent.pk),
                    "parent_field": parent_field,
                    "child_field": child_field,
                    "type": relationship.get("type", "many-to-one"),
                }

            layer.relationship = relationship
    if "land_information" in data:
        config = data["land_information"]

        if not isinstance(config, dict):
            raise ImportValidationError(
                "Land Information settings must be a JSON object."
            )

        allowed_fields = {
            "enabled",
            "display_name",
            "name_field",
            "show_filter",
            "show_boundary",
            "filter_order",
            "show_in_administrative_boundary",
            "boundary_color",
            "verification_field",
            "verified_value",
            "unverified_value",
        }

        if set(config) - allowed_fields:
            raise ImportValidationError(
                "Land Information settings contain unsupported properties."
            )

        for field in (
            "enabled",
            "show_filter",
            "show_boundary",
            "show_in_administrative_boundary",
        ):
            if field in config and not isinstance(config[field], bool):
                raise ImportValidationError(
                    f"{field} must be true or false."
                )

        if "display_name" in config:
            value = config["display_name"]

            if not isinstance(value, str) or not value.strip():
                raise ImportValidationError(
                    "Display name cannot be empty."
                )

        if "name_field" in config:
            value = config["name_field"]

            if value and value not in layer.field_names:
                raise ImportValidationError(
                    "Name field does not exist in this layer."
                )

        if "boundary_color" in config:
            value = config["boundary_color"]

            if not isinstance(value, str) or not re.fullmatch(
                r"#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})",
                value,
            ):
                raise ImportValidationError(
                    "Boundary color must be a valid hexadecimal color."
                )

        if "verification_field" in config:
            value = config["verification_field"]

            if value and value not in layer.field_names:
                raise ImportValidationError(
                    "Verification field does not exist in this layer."
                )

        for field in ("verified_value", "unverified_value"):
            if field in config and not isinstance(config[field], str):
                raise ImportValidationError(
                    f"{field} must be a string."
                )

        if "filter_order" in config:
            value = config["filter_order"]

            if (
                isinstance(value, bool)
                or not isinstance(value, int)
                or value < 1
            ):
                raise ImportValidationError(
                    "Filter order must be a positive integer."
                )

        layer.land_information = config
    if extra:
        raise ImportValidationError(
            "Unsupported setting(s): " + ", ".join(sorted(extra))
        )

    for field in ("name", "group"):
        if field in data:
            value = str(data[field]).strip()
            maximum = 120 if field == "name" else 80

            if not value or len(value) > maximum:
                raise ImportValidationError(
                    f"{field} must be 1-{maximum} characters."
                )

            setattr(layer, field, value)

    if "project_id" in data:
        value = data["project_id"]
        layer.project_id = (
            int(value) if value is not None and value != "" else None
        )

        if layer.project_id is not None and layer.project_id <= 0:
            raise ImportValidationError(
                "Project ID must be positive."
            )

    for field in (
        "is_visible",
        "show_labels",
        "show_popup",
        "show_attributes",
    ):
        if field in data:
            value = data[field]

            if not isinstance(value, bool):
                raise ImportValidationError(
                    f"{field} must be true or false."
                )

            setattr(layer, field, value)

    for collection in ("attribute_fields", "popup_fields"):
        if collection in data:
            value = data[collection]

            if (
                not isinstance(value, list)
                or not all(isinstance(v, str) for v in value)
            ):
                raise ImportValidationError(
                    f"{collection} must be a list of field names."
                )

            if (
                len(set(value)) != len(value)
                or any(v not in layer.field_names for v in value)
            ):
                raise ImportValidationError(
                    f"{collection} contains duplicate or unknown field names."
                )

            setattr(layer, collection, value)

    if "label_field" in data:
        value = str(data["label_field"])

        if value and value not in layer.field_names:
            raise ImportValidationError(
                "Choose a field that exists in the uploaded shapefile."
            )

        layer.label_field = value

    for field, low, high in [
        ("label_min_zoom", 0, 22),
        ("label_size", 8, 26),
    ]:
        if field in data:
            value = int(data[field])

            if not low <= value <= high:
                raise ImportValidationError(
                    f"{field} must be between {low} and {high}."
                )

            setattr(layer, field, value)

    if "style" in data:
        style = data["style"]

        if not isinstance(style, dict):
            raise ImportValidationError(
                "Style must be a JSON object."
            )

        allowed = {
            "color",
            "fill_opacity",
            "line_width",
            "point_radius",
            "raster_opacity",
            "render_mode",
            "categorized",
        }

        if set(style) - allowed:
            raise ImportValidationError(
                "Unknown style property."
            )

        new_style = dict(layer.style)

        if "render_mode" in style:
            mode = style["render_mode"]
            if not isinstance(mode, str) or mode not in ("single", "categorized", "outline", "none"):
                raise ImportValidationError("Invalid vector display method.")
            if layer.geometry_type == "Raster" and mode != "single":
                raise ImportValidationError("Raster layers cannot use vector rendering modes.")
            if mode == "outline" and layer.geometry_type != "Polygon":
                raise ImportValidationError("Outline-only is available for polygon layers.")
            new_style["render_mode"] = mode

        if "color" in style:
            if (
                not isinstance(style["color"], str)
                or not re.fullmatch(
                    r"#[0-9a-fA-F]{6}",
                    style["color"],
                )
            ):
                raise ImportValidationError(
                    "Color must be a six-digit hex value, e.g. #2563eb."
                )

            new_style["color"] = style["color"]

        for key, low, high in [
            ("fill_opacity", 0, 1),
            ("raster_opacity", 0, 1),
            ("line_width", 0.5, 12),
            ("point_radius", 2, 18),
        ]:
            if key in style:
                val = float(style[key])

                if not math.isfinite(val) or not low <= val <= high:
                    raise ImportValidationError(
                        f"{key} must be between {low} and {high}."
                    )

                new_style[key] = val

        if "categorized" in style:
            categorized = style["categorized"]
            if categorized is None:
                new_style.pop("categorized", None)
            else:
                if layer.geometry_type == "Raster":
                    raise ImportValidationError(
                        "Categorized symbology is available for vector layers only."
                    )
                if not isinstance(categorized, dict) or set(categorized) != {
                    "field", "categories", "default_color"
                }:
                    raise ImportValidationError(
                        "Categorized symbology requires field, categories and default_color."
                    )
                field = categorized["field"]
                if not isinstance(field, str) or field not in layer.field_names:
                    raise ImportValidationError(
                        "Choose a symbology field from the uploaded attributes."
                    )
                fallback = categorized["default_color"]
                if not isinstance(fallback, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", fallback):
                    raise ImportValidationError("Default category color must be a six-digit hex value.")
                categories = categorized["categories"]
                if not isinstance(categories, list) or not 1 <= len(categories) <= 100:
                    raise ImportValidationError("Choose between 1 and 100 category values.")
                seen = set()
                for entry in categories:
                    if not isinstance(entry, dict) or set(entry) != {"value", "color"}:
                        raise ImportValidationError("Each category requires value and color.")
                    value, color = entry["value"], entry["color"]
                    if not isinstance(value, str) or len(value) > 255 or value in seen:
                        raise ImportValidationError("Category values must be unique text up to 255 characters.")
                    if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                        raise ImportValidationError("Each category color must be a six-digit hex value.")
                    seen.add(value)
                new_style["categorized"] = {
                    "field": field,
                    "default_color": fallback,
                    "categories": [{"value": e["value"], "color": e["color"]} for e in categories],
                }

        layer.style = new_style

    if layer.geometry_type == "Raster" and (
        layer.show_labels
        or layer.show_attributes
        or layer.show_popup
    ):
        raise ImportValidationError(
            "Raster layers cannot enable vector labels or attributes."
        )

    if (
        layer.publication
        and layer.group.strip().lower() == "cadastral"
    ):
        raise ImportValidationError(
            "Cadastral layers require a relationship-managed workflow."
        )

    if layer.show_labels and not layer.label_field:
        raise ImportValidationError(
            "Select a label field before enabling labels."
        )

    return layer
