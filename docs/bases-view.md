# Obsidian Bases View

On Obsidian 1.10 and above, Map View implements a **view for Obsidian Bases**, where the map controls work as Bases controls and all Map View functionality continues to work.

## Setting Up a Bases Map View

1. In the Bases view selector, click **Add View**.
2. Choose **Map View** as the view type.

## Filtering

- Filtering is based on your **Base filter**.
- Add an optional **additional Map View query** (e.g. `tag:#dogs`) in the view's "additional filters" field.

## Limitations

::: info
Bases work only at the resolution of complete files. They do **not** support:

- Inline tags
- Inline markers
- Other inline content
  :::

## Marker pictures and previews

In **Configure view → View**, turn on **Picture in Marker**. In the regular map, use the **View** panel. These desktop options are off by default.

![A group of four pins showing a photo of Villa dei Vescovi above three area outlines](/img/marker-preview.png)

_Example from a customized map. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)._

- Leave **Picture Property** empty to use the first supported image embedded in the note. An earlier PDF or audio embed is skipped.
- Enter a property name such as `cover` to use that property instead. Use a vault path, a link such as `"[[photos/villa.jpg]]"`, or a list of links. A missing image leaves the icon in place. External URLs are never fetched.
- **Names Below Pins** replaces permanent side labels with plain text under visible pins.
- **Radial Cluster Preview** opens a ring of pins when you hover over a group. Move toward a pin to preview it, click to open the note, or press Escape to close. Enable the plugin's cluster preview setting first. Groups larger than 48 or with unsupported markers keep the standard popup.
- **Preview Zero-Opacity Markers** adds a small hover target to locations whose display rule sets marker opacity to zero. A polygon from the same note supplies the outline. Enable pictures to use the note image when available.
- **Drag Pins in Edit Mode** allows a left-button drag on an unlocked map in Edit Mode. The tip follows the pointer. Drop to update the location, or press Escape to cancel. The polygon stays unchanged.

The preview uses pointed pins and the display rule's marker color. Simple circles and mobile views keep the standard rendering. Pictures are local PNG, JPEG, GIF, WebP, BMP or AVIF files. Each map caches up to 24 static thumbnails.

## Optional GeoJSON behavior

Under **Settings → Map View → Paths, GeoJSONs, GPXs**, enable indexing for notes with a location property and restart to include existing notes. Embedded GeoJSON maps can be unlocked and given a height such as 300 px. The option to include the note's markers applies when GeoJSON is its only code block. Multiple blocks keep separate line filters.

With feature styles enabled, a GeoJSON feature can override a display rule using hex `stroke` and `fill`, numeric `stroke-width`, `stroke-opacity` and `fill-opacity`, and a dash sequence such as `"stroke-dasharray": "5 4"`. For example, use `"fill-opacity": 0.1` for a 10% fill. Omit the dash sequence for a solid outline with the default rule.

To replace a tile source, edit its name and URL in the existing row under **Map Sources**. This keeps the source index used by presets. Restarting no longer inserts a missing source at the front of a nonempty list.
