import { it, expect, vi } from 'vitest';
import { PinDrag } from 'src/pinDrag';
import type { MetadataCache, TFile, App } from 'obsidian';
import type { MapContainer } from 'src/mapContainer';
import type { FileMarker } from 'src/fileMarker';
import * as L from 'leaflet';

const note = { path: 'notes/place.md' } as TFile;
import {
    areStatesEqual,
    stateFromParsedUrl,
    stateToRawObject,
    type MapState,
} from 'src/mapState';
it('round trips the view option and distinguishes false from a truthy string', () => {
    const state = { mapCenter: L.latLng(1, 2), dragPins: true } as MapState;
    expect(stateFromParsedUrl(stateToRawObject(state)).dragPins).toBe(true);
    expect(areStatesEqual(state, { ...state, dragPins: false })).toBe(false);
    expect(stateFromParsedUrl({ dragPins: 'false' }).dragPins).toBe(false);
});
it('rejects drops outside edit mode, locked maps and stale positions', async () => {
    const state = { dragPins: true, editMode: false, lock: false };
    const view = {
        state,
        display: { map: {} },
        settings: { frontMatterKey: 'location' },
    } as unknown as MapContainer;
    const data = { location: '1,2', title: 'Keep' };
    const processFrontMatter = vi.fn(
        (_file: TFile, fn: (record: typeof data) => void) => fn(data),
    );
    const previews = new PinDrag(
        view,
        () => ({ fileManager: { processFrontMatter } }) as unknown as App,
    );
    const marker = {
        layerType: 'fileMarker',
        location: L.latLng(1, 2),
        isFrontmatterMarker: true,
        file: note,
    } as FileMarker;
    const save = () => previews['savePreviewPosition'](marker, L.latLng(3, 4));
    await save();
    state.editMode = true;
    state.lock = true;
    await save();
    expect(processFrontMatter).not.toHaveBeenCalled();
    state.lock = false;
    await save();
    expect(data).toEqual({ location: '3,4', title: 'Keep' });
    await expect(save()).rejects.toThrow('Stale');
});
