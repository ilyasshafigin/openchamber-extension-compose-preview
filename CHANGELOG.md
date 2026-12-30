# Changelog

## [0.8.0]

- Add named screen groups with variant comparison and one-at-a-time viewing while retaining the legacy image-gallery format.
- Show group, screen, and variant labels above previews in chat and exported PNG galleries.
- Open chat galleries in the Compose Preview panel without rerendering; use SDK controls and remove the panel checkerboard background.

## [0.7.0]

- Add native settings under **Settings → Extensions → Compose Preview** to control automatic rendering after file selection and preview ID visibility.
- Let users choose the column limit and theme for whole-gallery PNG exports.
- Require OpenChamber 2.11.1 or newer.

## [0.6.0]

- Accept local JPEG and static WebP images alongside PNG in chat galleries.
- Raise the loading limits per gallery to 128 MiB and 80 million pixels.
- Export up to eight previews per row within each group, independent of chat width. PNG export uses 3× when it fits, with 2× and 1× fallbacks and a larger canvas limit.
- Keep export buttons and enlarged-view controls visible while scrolling, without a full-width bar.

## [0.5.1]

- Click an enlarged preview again to return to the gallery.
- Fit the enlarged viewer to its contents up to OpenChamber's height limit, with internal scrolling for taller images.

## [0.5.0]

- Show rendered previews in one adaptive, grouped gallery in chat, with optional title and footer text and click-to-enlarge images.
- Add **Copy image** to copy the entire gallery as one PNG on supported macOS hosts, with confirmation in an OpenChamber notification.
- Add **Save As…** to save the entire chat gallery as one PNG using the save dialog on the Mac running OpenChamber.
- Add Previous/Next and arrow-key navigation in the enlarged viewer, with **Copy image** for the current preview.

## [0.4.0]

- Use `compose-render` with fallback to the legacy `compose-preview` CLI.
- Update sample project dependencies.

## [0.3.0]

- Add the Compose Preview extension and sample Compose project.
- Add a screenshot of the sample previews.
