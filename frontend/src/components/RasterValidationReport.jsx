import { FileCheck2, AlertTriangle } from 'lucide-react';

const text = value => value == null ? 'Not provided' : String(value);

export default function RasterValidationReport({ report, optimize, onOptimize }) {
  if (!report) return null;
  const rows = [
    ['Original file', report.filename],
    ['GDAL detected format', report.driver],
    ['File size', `${(report.file_size_bytes / 1024 ** 3).toFixed(2)} GiB`],
    ['Coordinate system', report.source_crs],
    ['Dimensions', `${report.width?.toLocaleString()} × ${report.height?.toLocaleString()} pixels`],
    ['Raster bands', report.bands],
    ['Band data types', report.data_types?.join(', ')],
    ['Band color interpretation', report.color_interpretation?.join(', ')],
    ['NoData values', report.nodata?.map(v => v ?? 'None').join(', ')],
    ['Pixel resolution (native CRS units)', report.pixel_size?.map(v => Number(v).toPrecision(6)).join(' × ')],
    ['WGS84 extent (west, south, east, north)', report.bbox?.map(v => Number(v).toFixed(6)).join(', ')],
    ['Detected overviews', report.overview_count],
    ['Recommendation', report.recommended_action],
  ];
  return <section className="preview-card" aria-label="GDAL raster validation report" style={{marginTop:12}}>
    <h3 style={{display:'flex',gap:8,alignItems:'center'}}><FileCheck2 size={18}/> GDAL inspection report</h3>
    <p className="form-hint">Review the detected metadata before publishing. Inspection reads georeferencing and dataset metadata; it is not a full pixel-by-pixel corruption test.</p>
    <div style={{overflowX:'auto'}}>
      <table style={{width:'100%',fontSize:12,borderCollapse:'collapse'}}>
        <tbody>{rows.map(([label,value])=><tr key={label}>
          <th style={{textAlign:'left',padding:'6px',verticalAlign:'top',borderBottom:'1px solid #ddd'}}>{label}</th>
          <td style={{padding:'6px',borderBottom:'1px solid #ddd',overflowWrap:'anywhere'}}>{text(value)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {(report.warnings||[]).map((warning,index)=><p key={index} className="form-hint" style={{display:'flex',gap:6}}>
      <AlertTriangle size={15} style={{flexShrink:0}}/>{warning}
    </p>)}
    <label className="switch-line" style={{marginTop:10}}>
      <span>Optimize with GDAL (new tiled BigTIFF and overviews)</span>
      <input type="checkbox" checked={report.requires_conversion || optimize}
        disabled={report.requires_conversion} onChange={event=>onOptimize(event.target.checked)} />
    </label>
    <p className="form-hint">{report.requires_conversion
      ? 'This source format requires conversion to GeoTIFF. The conversion starts only after approval.'
      : 'For an already valid GeoTIFF, leave optimization off to avoid duplicating a large raster. GeoServer will publish the original directly.'}</p>
  </section>;
}
