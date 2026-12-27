import type { Marker } from 'leaflet';
import type { Polygon, MultiPolygon } from 'geojson';
import type MapViewPlugin from './main';
import type { FileMarker } from './fileMarker';
import type { GeoJsonLayer } from './geojsonLayer';
import './areaPreviews.css';
export class AreaPreviews {
    private pinShapes = new WeakMap<object, string>();
    attach(layer: Marker, marker: FileMarker, plugin: MapViewPlugin) {
        const decorate = (pin: HTMLElement, group: boolean) => {
            if (
                !pin ||
                pin.tagName === 'IMG' ||
                pin.querySelector('.mv-area-shape')
            )
                return;
            const doc = pin.ownerDocument;
            const head = doc.createElement('span');
            head.className = 'mv-area-shape';
            const color = (
                layer.options.icon.options as { markerColor?: string }
            ).markerColor;
            if (color && doc.defaultView.CSS?.supports('color', color))
                head.style.backgroundColor = color;
            if (!group) {
                pin.classList.add('mv-area-marker');
                const spot = doc.createElement('span');
                spot.className = 'mv-area-spot';
                pin.replaceChildren(spot);
            } else pin.replaceChildren();
            pin.appendChild(head);
            this.prepareAreaShape(
                pin,
                head,
                marker,
                plugin,
                group ? 'mv-preview' : 'mouseenter',
            );
        };
        if (
            !layer.options.icon ||
            !(
                'markerColor' in layer.options.icon.options ||
                'html' in layer.options.icon.options
            )
        )
            return;
        layer.setOpacity(1);
        layer.on('add', () => {
            const shadow = (layer as Marker & { _shadow?: HTMLElement })
                ._shadow;
            if (shadow) shadow.style.display = 'none';
            decorate(layer.getElement(), false);
        });
        layer.on('mapview:preview', (event) =>
            decorate(
                (event as unknown as { element: HTMLElement }).element,
                true,
            ),
        );
    }
    private prepareAreaShape(
        pin: HTMLElement,
        head: HTMLElement,
        marker: FileMarker,
        plugin: MapViewPlugin,
        enter: string,
    ) {
        const cache = this.pinShapes;
        const doc = pin.ownerDocument;
        const render = () => {
            if (!pin.isConnected || head.querySelector('.mv-outline')) return;
            let geometry: Polygon | MultiPolygon;
            for (const layer of plugin.layerCache.getLayersByFile(
                marker.file.path,
            )) {
                const data = (layer as GeoJsonLayer).geojson;
                if (!data) continue;
                const shapes =
                    data.type === 'FeatureCollection'
                        ? data.features.map((f) => f.geometry)
                        : [data.type === 'Feature' ? data.geometry : data];
                geometry = shapes.find(
                    (g): g is Polygon | MultiPolygon =>
                        g?.type === 'Polygon' || g?.type === 'MultiPolygon',
                );
                if (geometry) break;
            }
            if (!geometry) {
                if (!head.firstChild) head.textContent = '•';
                return;
            }
            let d = cache.get(geometry);
            if (!d) {
                const rings =
                    geometry.type === 'Polygon'
                        ? geometry.coordinates
                        : geometry.coordinates.flat();
                let w = Infinity,
                    e = -Infinity,
                    s = Infinity,
                    n = -Infinity;
                for (const ring of rings)
                    for (const [x, y] of ring) {
                        w = Math.min(w, x);
                        e = Math.max(e, x);
                        s = Math.min(s, y);
                        n = Math.max(n, y);
                    }
                const ratio = Math.cos(((s + n) * Math.PI) / 360);
                const scale = 90 / Math.max((e - w) * ratio, n - s);
                if (!(scale > 0 && Number.isFinite(scale))) return;
                d = '';
                for (const ring of rings) {
                    let last = '',
                        part = '',
                        count = 0;
                    for (const [x, y] of ring) {
                        const point =
                            Math.round(
                                100 + (x - (w + e) / 2) * ratio * scale * 2,
                            ) +
                            ',' +
                            Math.round(100 - (y - (s + n) / 2) * scale * 2);
                        if (point === last) continue;
                        part += (count++ ? 'L' : 'M') + point;
                        last = point;
                    }
                    if (count >= 3) d += part + 'Z';
                }
                if (!d) return;
                cache.set(geometry, d);
            }
            const svg = doc.createElementNS(
                'http://www.w3.org/2000/svg',
                'svg',
            );
            svg.setAttribute('viewBox', '0 0 200 200');
            svg.setAttribute('class', 'mv-outline');
            const path = doc.createElementNS(
                'http://www.w3.org/2000/svg',
                'path',
            );
            path.setAttribute('fill', 'white');
            path.setAttribute('fill-rule', 'evenodd');
            path.setAttribute('d', d);
            svg.appendChild(path);
            if (head.firstChild?.nodeType === 3) head.firstChild.remove();
            head.prepend(svg);
        };
        pin.addEventListener(enter, render);
        const win = doc.defaultView;
        if (win.requestIdleCallback) win.requestIdleCallback(render);
        else win.setTimeout(render, 40);
    }
}
