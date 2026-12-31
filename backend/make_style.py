import base64, getpass, json, urllib.request, urllib.error

BASE = "http://localhost:8080/geoserver/rest"
user = input("GeoServer username: ")
password = getpass.getpass("GeoServer password: ")
auth = "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()

def send(method, url, body, content_type):
    req = urllib.request.Request(url, data=body.encode(), method=method,
                                 headers={"Authorization": auth, "Content-Type": content_type})
    try:
        with urllib.request.urlopen(req) as res:
            print(method, res.status, "OK")
    except urllib.error.HTTPError as e:
        print(method, e.code, e.read().decode()[:300])

def env(name, default):
    return (f'<ogc:Function name="env"><ogc:Literal>{name}</ogc:Literal>'
            f'<ogc:Literal>{default}</ogc:Literal></ogc:Function>')

color = env("color", "#2563eb")
sld = f'''<?xml version="1.0" encoding="UTF-8"?>
<StyledLayerDescriptor version="1.0.0" xmlns="http://www.opengis.net/sld" xmlns:ogc="http://www.opengis.net/ogc">
<NamedLayer><Name>mauza</Name><UserStyle><FeatureTypeStyle><Rule><PolygonSymbolizer>
<Fill><CssParameter name="fill">{color}</CssParameter>
<CssParameter name="fill-opacity">{env("opacity", "0.3")}</CssParameter></Fill>
<Stroke><CssParameter name="stroke">{color}</CssParameter>
<CssParameter name="stroke-width">0.3</CssParameter></Stroke>
</PolygonSymbolizer></Rule></FeatureTypeStyle></UserStyle></NamedLayer>
</StyledLayerDescriptor>'''

send("POST", f"{BASE}/workspaces/gis_lab/styles?name=mauza_dynamic", sld,
     "application/vnd.ogc.sld+xml")
send("PUT", f"{BASE}/layers/gis_lab:mauza",
     json.dumps({"layer": {"defaultStyle": {"name": "mauza_dynamic", "workspace": "gis_lab"}}}),
     "application/json")