import { it, expect, vi } from 'vitest';
import { RadialClusters } from 'src/radialClusters';
import type { MapContainer } from 'src/mapContainer';
import type { FileMarker } from 'src/fileMarker';
import * as L from 'leaflet';
import {
    areStatesEqual,
    stateFromParsedUrl,
    stateToRawObject,
    type MapState,
} from 'src/mapState';
it('round trips the view option and distinguishes false from a truthy string', () => {
    const state = {
        mapCenter: L.latLng(1, 2),
        radialClusters: true,
    } as MapState;
    expect(stateFromParsedUrl(stateToRawObject(state)).radialClusters).toBe(
        true,
    );
    expect(areStatesEqual(state, { ...state, radialClusters: false })).toBe(
        false,
    );
    expect(stateFromParsedUrl({ radialClusters: 'false' }).radialClusters).toBe(
        false,
    );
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
    const previews = new RadialClusters(view);
    const children = ['East', 'West'].map((previewName) => ({
        previewName,
        fire: vi.fn(),
        options: {
            icon: {
                options: { markerColor: 'red' },
                createIcon: () => document.createElement('div'),
            },
        },
    }));
    for (const child of children)
        previews.register(
            child as unknown as L.Marker,
            { name: child.previewName } as FileMarker,
        );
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
        previews.closePinRing?.();
        container.remove();
        vi.useRealTimers();
    }
});
