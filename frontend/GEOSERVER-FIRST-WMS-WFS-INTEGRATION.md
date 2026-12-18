# GIS Automation Lab — GeoServer-first WFS / WMS integration

Source basis: `frontend.zip` and `back(1).zip` uploaded on 8 December 2026.

## Design decision

**Vector:** preserve the existing ZIP shapefile → Django validation → GeoServer Shapefile data store → **WFS GeoJSON** (`/api/layers/{uuid}/features/`) workflow. Attributes remain in `/api/layers/{uuid}/attributes/`.

**Raster:** two new *non-queued* workflows for data already present on the GIS server:

1. **Publish existing server GeoTIFF:** select a `.tif/.tiff` already stored in the project's approved directory. Django uses GeoServer REST `external.geotiff`, checks coverage metadata, verifies **WMS GetMap**, then saves the existing generic `Layer` record. No browser upload, file duplication, or mandatory GDAL processing.
2. **Register existing GeoServer coverage:** enter a raster *already published* inside the configured GeoServer workspace (coverage name without workspace prefix). Django validates the GeoServer REST coverage, checks its WMS image and adds only a catalog record. The original GeoServer coverage remains owned by GeoServer; deleting its Automation registration **does not delete the GeoServer coverage**.

Both raster methods appear immediately in `/api/layers/` **after successful verification**, then both Dataset Manager and `/gis-metaverse` render the same WMS tile route, `/api/layers/{uuid}/tile/?v={version}&bbox={bbox-epsg-3857}`. **No queue is involved.**

The legacy browser file transfer/worker is retained only as a secondary choice for files that are *not yet* accessible to GeoServer. Existing queued uploads are not silently published or discarded by this patch.

## Files modified/added

**Backend:**
- `api/server_raster.py` (NEW): project-safe file discovery, direct GeoTIFF publication, existing GeoServer coverage registration.
- `api/views/LayerView/ServerRasterViews.py` (NEW): local-development endpoints and authorization guard.
- `api/views/LayerView/__init__.py`, `api/urls.py`: routes and imports.
- `api/views/LayerView/LayerManagementViews.py`: unmanaged GeoServer coverages are unregistered without deleting their upstream store.
- `api/tests/test_server_raster.py` (NEW): path isolation and coverage metadata tests.

**Frontend:**
- `src/components/ServerRasterPublisher.jsx` (NEW): dedicated project/type/name/file/coverage UI.
- `src/components/UploadForm.jsx`: workflow selector; direct GeoServer methods are now primary.
- `src/api.js`: three API helpers.
- `src/pages/GISMetaverse/MetaverseDashboard.jsx`: project selector displays saved names when available.
- `scripts/check-direct-raster-api.mjs` (NEW): mock API smoke test.

No new Django model, migration, serializer or vector endpoint is required. Existing categorical vector styling is left intact.

## One-time local configuration

In `backend/.env` (local test only):

```dotenv
DJANGO_DEBUG=1
RASTER_SERVER_PUBLISH_ENABLED=1
RASTER_STORAGE_ROOT=E:\GISAutomation\raster_data
GEOSERVER_URL=http://127.0.0.1:8080/geoserver
GEOSERVER_WORKSPACE=gis_lab
GEOSERVER_USER=admin
GEOSERVER_PASSWORD=YOUR_REAL_PASSWORD
GEOSERVER_RASTER_SHARED_ROOT=E:\GISAutomation\raster_data
```

`RASTER_SERVER_PUBLISH_ENABLED=1` is intentionally an **explicit local-development gate**. The routes also require `DEBUG=True` and a loopback client address. Do not expose these endpoints publicly. Production requires staff authentication, CSRF protections where relevant, operation logs, role-based privileges and file-allowlisting.

The GeoServer service account (the JVM) must be able to **read** the selected file. Its view of the raster root must be configured in `GEOSERVER_RASTER_SHARED_ROOT` if it differs from Django's view. For a different host/container, mount the same dataset directory and set this to GeoServer's absolute path.

## Project-wise directory layout

Place the raster file on the server beforehand (outside the frontend). For example:

```text
E:\GISAutomation\raster_data\
  projects\
    chahar-bagh\
      project-45\
        dsm\
          Chahar_Bagh_DSM.tif        # May be 23 GB — no HTTP transfer required
        dtm\
          Chahar_Bagh_DTM.tif
        drone-imagery\
          2026-11-01_orthophoto.tif
        orthomosaic\
          Chahar_Bagh_Ortho.tif
```

Folder slugs and categories come from the existing `raster_details()` function; they cannot be set arbitrarily from the browser. The Django endpoint returns only files within the selected project/category folder, never arbitrary drives or paths.

Only `.tif` / `.tiff` are supported in the **direct external.geotiff** mode. ECW, JP2 or IMG can be converted upstream if necessary; or publish them through a compatible GeoServer store first and choose **Register existing GeoServer coverage**. This avoids pretending that a `.ecw` file can be published to GeoTIFF coverage stores without driver support.

## Run and test

1. Apply the ZIP, preserving your actual `backend/.env`, `frontend/package.json`, Vite config and `manage.py`. The supplied ZIPs were *source subtrees*, not standalone runnable projects.
2. Restart Django from the backend root:

   ```powershell
   python manage.py check --settings=server.settings.local
   python manage.py runserver 8000 --settings=server.settings.local
   ```

3. Restart Vite from frontend root: `npm run dev`.
4. Confirm GeoServer REST health: `http://127.0.0.1:8000/api/geoserver/health/`.
5. In Dataset Manager → **Upload dataset** choose **Publish existing GIS server GeoTIFF**. Enter `Project ID = 45`, `Project Name = Chahar Bagh`, `Raster type = DSM`, then **Find GeoTIFFs**. Pick the existing file and click **Publish and add to GIS Metaverse**.
6. Alternatively, if that file is already published in GeoServer, choose **Register already published GeoServer WMS** and enter its coverage name, e.g. `Chahar_Bagh_DSM` (omit `gis_lab:`).
7. Verify `/api/layers/` returns a new `geometry_type: "Raster"`, `publication.kind: "wms"`, `bbox` and `is_visible: true`. It should immediately appear in the existing Map Layers panel; select it and open `/gis-metaverse` to verify the map, project filter, category and opacity.
8. Confirm vectors still use their existing `publication.kind: "wfs"` and their attributes load.

Optional checks:

```powershell
python manage.py test api.tests.test_server_raster --settings=server.settings.local
```

From frontend root: `node scripts/check-direct-raster-api.mjs`.

## Status and limitations

- **Implementation:** source patch complete; Python compile and offline JS checks were run in the creation environment.
- **Live status:** real GeoServer, PostgreSQL, Django, filesystem and MapLibre integration were **not available in this environment**. A genuine 23 GB coverage has **not been verified** here.
- **Performance:** skipping upload/conversion does not make GeoServer rendering of an unoptimized 23 GB TIFF instantaneous. For fast display, create internal tiling/overviews outside this registration path or configure GeoWebCache; raster styling/DSM and DTM elevation ramps remain separate tasks.
- **Existing queued sessions:** remain untouched. Move/copy or hardlink a completed source GeoTIFF into the approved project directory before direct registration, or use the existing worker. Do not manually manipulate session manifests.
- **Name and file ownership:** Automation-managed direct GeoTIFF stores can be removed via the normal layer delete action, but source files stay on disk. Pre-existing GeoServer coverages are never deleted by removing the Automation registration.
