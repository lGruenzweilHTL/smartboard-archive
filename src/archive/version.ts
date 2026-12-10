/**
 * Bump when the files written to `site/data/` change for the same input (data format, SVG rendering,
 * catalog behaviour). Every class is rebuilt on the next run. Together with a hash of the output-relevant
 * settings it forms the version check in `site/data/_build.json`.
 */
export const RENDERER_VERSION = 5;
