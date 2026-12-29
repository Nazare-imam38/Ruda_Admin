export default function RasterDataPanel({ layers, onLayerChange }) {
  const rasterLayers = layers.filter(layer => layer.geometry_type === 'Raster');

  return (
    <div className="p-3">
      <div className="overflow-hidden rounded-md border border-[#13593f] bg-[#031a14] shadow-md">
        <h3 className="border-b border-[#0c3d2d] bg-[#06291f] px-3 py-2.5 text-xs font-semibold text-white">
          Raster Layers
        </h3>
        {rasterLayers.length ? rasterLayers.map(layer => {
          const opacity = Math.round((layer.style?.layer_opacity ?? 1) * 100);
          return (
            <div key={layer.id} className="border-b border-[#0c3d2d] bg-[#06291f] px-2.5 py-2 last:border-b-0">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(layer.is_visible)}
                  onChange={event => onLayerChange(layer.id, { is_visible: event.target.checked })}
                  className="h-3.5 w-3.5 shrink-0 accent-[#9be37b]"
                  aria-label={`Show ${layer.name}`}
                />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-white/85">{layer.name}</span>
              </div>
              <div className="mt-1 flex items-center gap-2 pl-6">
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={opacity}
                  onChange={event => onLayerChange(layer.id, {
                    style: { ...layer.style, layer_opacity: Number(event.target.value) / 100 },
                  })}
                  className="h-1.5 min-w-0 flex-1 accent-[#9be37b]"
                  aria-label={`${layer.name} opacity`}
                />
                <span className="w-9 shrink-0 text-right text-[11px] font-medium text-white/60">{opacity}%</span>
              </div>
            </div>
          );
        }) : (
          <p className="px-3 py-4 text-xs text-white/60">No raster layers are available.</p>
        )}
      </div>
    </div>
  );
}
