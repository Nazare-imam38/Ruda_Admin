export const BASEMAPS = [
  {
    id: 'satellite', name: 'Satellite',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Tiles © Esri',
    preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/4/5/7',
  },
  {
    id: 'streets', name: 'Streets',
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    attribution: '© OpenStreetMap contributors',
    preview: 'https://tile.openstreetmap.org/4/7/5.png',
  },
  {
    id: 'light', name: 'Light',
    tiles: ['https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png'],
    attribution: '© CARTO, © OpenStreetMap contributors',
    preview: 'https://a.basemaps.cartocdn.com/light_all/4/7/5.png',
  },
  {
    id: 'dark', name: 'Dark',
    tiles: ['https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'],
    attribution: '© CARTO, © OpenStreetMap contributors',
    preview: 'https://a.basemaps.cartocdn.com/dark_all/4/7/5.png',
  },
  {
    id: 'outdoors', name: 'Outdoors',
    tiles: ['https://tile.opentopomap.org/{z}/{x}/{y}.png'],
    attribution: '© OpenTopoMap contributors',
    preview: 'https://tile.opentopomap.org/4/7/5.png',
  },
  {
    id: 'esri-imagery', name: 'ESRI Imagery',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Tiles © Esri',
    preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/4/5/7',
  },
  {
    id: 'esri-streets', name: 'ESRI Streets',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Tiles © Esri',
    preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/4/5/7',
  },
  {
    id: 'esri-topo', name: 'ESRI Topo',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Tiles © Esri',
    preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/4/5/7',
  },
  {
    id: 'esri-light', name: 'ESRI Light Gray',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Tiles © Esri',
    preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/4/5/7',
  },
  {
    id: 'esri-natgeo', name: 'ESRI NatGeo',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Tiles © Esri',
    preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/4/5/7',
  },
];
