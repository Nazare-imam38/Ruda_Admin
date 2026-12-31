from django.urls import path

from api.views import *
from api.views.LayerView.raster.ServerRasterViews import (
    ServerRasterFilesView,
    ServerRasterPublishView,
    ExistingCoverageRegisterView,
)
from api.views.LayerView.raster.LargeRasterUploadViews import (
    LargeRasterSessionView,
    LargeRasterSessionDetailView,
    LargeRasterChunkView,
    LargeRasterFinishView,
    RasterReinspectView,
    RasterApproveView,
)


urlpatterns = [
    path('server-rasters/files/', ServerRasterFilesView.as_view(), name='server-raster-files'),
    path('server-rasters/publish/', ServerRasterPublishView.as_view(), name='server-raster-publish'),
    path('server-rasters/register/', ExistingCoverageRegisterView.as_view(), name='server-raster-register'),
    path('raster-uploads/', LargeRasterSessionView.as_view(), name='raster-upload-create'),
    path('raster-uploads/<uuid:upload_id>/', LargeRasterSessionDetailView.as_view(), name='raster-upload-status'),
    path('raster-uploads/<uuid:upload_id>/chunk/', LargeRasterChunkView.as_view(), name='raster-upload-chunk'),
    path('raster-uploads/<uuid:upload_id>/finish/', LargeRasterFinishView.as_view(), name='raster-upload-finish'),
    path('raster-uploads/<uuid:upload_id>/inspect/', RasterReinspectView.as_view(), name='raster-upload-inspect'),
    path('raster-uploads/<uuid:upload_id>/approve/', RasterApproveView.as_view(), name='raster-upload-approve'),
    path("geoserver/health/", GeoServerHealthView.as_view()),
    path("layers/<uuid:layer_id>/tile/", RasterTileView.as_view()),
    path("layers/<uuid:layer_id>/rollback/", RollbackView.as_view()),
    path("health/", HealthView.as_view(), name="health"),
    path("layers/preview/", PreviewView.as_view(), name="preview"),
    path("layers/", LayersView.as_view(), name="layers"),
    path("layers/<uuid:layer_id>/", LayerDetailView.as_view(), name="layer-detail"),
    path("layers/<uuid:layer_id>/replace/", ReplaceView.as_view(), name="layer-replace"),
    path("layers/<uuid:layer_id>/features/", FeaturesView.as_view(), name="features"),
    path("layers/<uuid:layer_id>/attributes/", AttributesView.as_view(), name="attributes"),
    path("layers/<uuid:layer_id>/bulk-update/", FeatureBulkUpdateView.as_view(), name="bulk-update-features"),
    path("layers/<uuid:layer_id>/distinct-values/", FeatureDistinctValuesView.as_view(), name="distinct-layer-values"),

    path(
        "layers/<uuid:layer_id>/features/<int:feature_id>/update/",
        FeatureUpdateView.as_view(),
        name="update-feature",
    ),
    path(
        "layers/<uuid:layer_id>/features/<int:feature_id>/delete/",
        FeatureDeleteView.as_view(),
        name="delete-feature",
    ),
]
