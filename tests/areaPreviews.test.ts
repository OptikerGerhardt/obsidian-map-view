import { it, expect } from 'vitest';
import * as L from 'leaflet';
import { AreaPreviews } from 'src/areaPreviews';
import type { FileMarker } from 'src/fileMarker';
import type MapViewPlugin from 'src/main';
import {
    areStatesEqual,
    stateFromParsedUrl,
    stateToRawObject,
    type MapState,
} from 'src/mapState';
it('round trips the view option and distinguishes false from a truthy string', () => {
    const state = { mapCenter: L.latLng(1, 2), areaPreviews: true } as MapState;
    expect(stateFromParsedUrl(stateToRawObject(state)).areaPreviews).toBe(true);
    expect(areStatesEqual(state, { ...state, areaPreviews: false })).toBe(
        false,
    );
    expect(stateFromParsedUrl({ areaPreviews: 'false' }).areaPreviews).toBe(
        false,
    );
});
it.each(['Polygon', 'MultiPolygon'])(
    'renders a %s as a finite outline',
    (type) => {
        const coordinates = [
            [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 0],
            ],
        ];
        const plugin = {
            layerCache: {
                getLayersByFile: () => [
                    {
                        geojson: {
                            type,
                            coordinates:
                                type === 'Polygon'
                                    ? coordinates
                                    : [coordinates],
                        },
                    },
                ],
            },
        } as unknown as MapViewPlugin;
        const layer = L.marker([0, 0], { icon: L.divIcon(), opacity: 0 });
        const pin = document.createElement('div');
        document.body.appendChild(pin);
        layer.getElement = () => pin;
        new AreaPreviews().attach(
            layer,
            { file: { path: 'area.md' } } as FileMarker,
            plugin,
        );
        layer.fire('add');
        pin.dispatchEvent(new Event('mouseenter'));
        expect(pin.querySelector('path')?.getAttribute('d')).toMatch(
            /^M[0-9,L]+Z$/,
        );
        pin.remove();
    },
);
