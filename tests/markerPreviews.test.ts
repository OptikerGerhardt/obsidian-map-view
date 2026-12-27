import { describe, it, expect, vi } from 'vitest';
import type { MetadataCache, TFile, App } from 'obsidian';
import { markerPicture } from 'src/markerPictures';
import { featureStyles } from 'src/featureStyles';
import {
    sameMarkerOptions,
    stateFromParsedUrl,
    stateToRawObject,
    type MapState,
} from 'src/mapState';
import { MarkerPreviews } from 'src/markerPreviews';
import type { MapContainer } from 'src/mapContainer';
import type { FileMarker } from 'src/fileMarker';
import * as L from 'leaflet';

const note = { path: 'notes/place.md' } as TFile;
function cacheFor(cover?: unknown) {
    const lookup = vi.fn((path: string) =>
        path === 'missing.png'
            ? null
            : { path, extension: path.split('.').pop() },
    );
    return {
        getFileCache: () => ({
            frontmatter: { cover },
            embeds: [
                { link: 'doc.pdf' },
                { link: 'first.jpg' },
                { link: 'second.png' },
            ],
        }),
        getFirstLinkpathDest: lookup,
    } as unknown as MetadataCache;
}
describe('Picture in Marker', () => {
    it('selects the first local image in document order', () => {
        const cache = cacheFor('other.jpg');
        expect(markerPicture(cache, note, '  ')?.path).toBe('first.jpg');
        expect(cache.getFirstLinkpathDest).toHaveBeenCalledWith(
            'first.jpg',
            note.path,
        );
    });
    it('resolves lists, aliases, wikilinks and Markdown paths', () => {
        expect(
            markerPicture(
                cacheFor(['missing.png', '![[photos/a.PNG|200]]']),
                note,
                ' cover ',
            )?.path,
        ).toBe('photos/a.PNG');
        expect(
            markerPicture(cacheFor('![image](local.jpg)'), note, 'cover')?.path,
        ).toBe('local.jpg');
    });
    it('does not fetch remote pictures or substitute another field', () => {
        const cache = cacheFor('https://example.org/a.jpg');
        expect(markerPicture(cache, note, 'cover')).toBeNull();
        expect(markerPicture(cache, note, 'missing')).toBeNull();
        expect(cache.getFirstLinkpathDest).not.toHaveBeenCalled();
    });
    it('preserves options across state serialization and parses explicit false', () => {
        const opts = {
            pictureInMarker: true,
            pictureProperty: 'image',
            areaPreviews: true,
            radialClusters: true,
            plainMarkerNames: true,
            dragPins: true,
        };
        const state = { mapCenter: L.latLng(1, 2), ...opts } as MapState;
        expect(stateFromParsedUrl(stateToRawObject(state))).toMatchObject(opts);
        expect(
            sameMarkerOptions(state, { ...state, pictureProperty: 'cover' }),
        ).toBe(false);
        expect(stateFromParsedUrl({ dragPins: 'false' }).dragPins).toBe(false);
    });
});
it('limits feature overrides to valid paint values', () => {
    expect(
        featureStyles({
            'stroke-dasharray': '5 4',
            'fill-opacity': 0.1,
            fill: '#fab',
            'stroke-width': -1,
            stroke: 'url(https://example.org)',
            interactive: false,
        }),
    ).toEqual({
        dashArray: '5 4',
        fillOpacity: 0.1,
        fillColor: '#fab',
        fill: true,
    });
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
    const previews = new MarkerPreviews(
        view,
        { fileManager: { processFrontMatter } } as unknown as App,
        null,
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

it('opens a neutral ring, leaves gaps and releases the overlay after shrinking', () => {
    vi.useFakeTimers();
    const container = document.createElement('div'),
        center = document.createElement('div');
    container.appendChild(center);
    document.body.appendChild(container);
    center.getBoundingClientRect = () => new DOMRect(80, 80, 40, 40);
    const map = { getContainer: () => container, on: vi.fn(), off: vi.fn() };
    const view = {
        state: { radialClusters: true },
        display: { map },
    } as unknown as MapContainer;
    const previews = new MarkerPreviews(view, null, null);
    const children = ['East', 'West'].map((previewName) => ({
        previewName,
        renderPreviewPin: vi.fn(),
        options: { icon: { createIcon: () => document.createElement('div') } },
    }));
    const event = {
        propagatedFrom: {
            getElement: () => center,
            getChildCount: () => children.length,
            getAllChildMarkers: () => children,
        },
    } as unknown as L.LeafletEvent;
    try {
        expect(previews.openPinRing(event)).toBe(true);
        const ring = container.querySelector('.mv-pin-ring');
        const move = (x: number, y: number) =>
            ring.dispatchEvent(
                new MouseEvent('pointermove', {
                    bubbles: true,
                    clientX: x,
                    clientY: y,
                }),
            );
        move(118, 100);
        expect(ring.querySelector('.mv-active')).toBeNull();
        move(135, 100);
        expect(ring.querySelector('.mv-ring-caption')?.textContent).toBe(
            'East',
        );
        move(100, 135);
        expect(ring.querySelector('.mv-active')).toBeNull();
        move(100, 230);
        vi.advanceTimersByTime(95);
        expect(ring.classList.contains('mv-ring-leaving')).toBe(true);
        move(100, 100);
        vi.advanceTimersByTime(250);
        expect(ring.isConnected).toBe(true);
        move(100, 230);
        vi.advanceTimersByTime(300);
        expect(ring.isConnected).toBe(false);
    } finally {
        previews.dispose();
        container.remove();
        vi.useRealTimers();
    }
});
