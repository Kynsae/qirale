/**
 * Collection of SVG path definitions used throughout the application.
 * This file serves as the single source of truth for all built-in SVG icons.
 */

import { SVGPath } from "../models/svg-path.model";

export const APP_ICONS = {
	arrow_top: [
		{
			d: "m18 11-6-6-6 6m6-6v14"
		}
	],
	chevron_bottom: [
		{
			d: "m6 9 6 6 6-6"
		}
	],
	filter: [
		{
			d: "M3 7h18M6 12h12m-8 5h4"
		}
	],
	panel: [
		{
			d: "M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6q.2-1.8 2-2Z"
		},
		{
			d: "M3 6a3 3 0 0 1 3-3h4v18H6a3 3 0 0 1-3-3z",
			fill: "currentColor"
		}
	],
	satellite: [
		{
			d: "m7.2 12-3.8 3.8a1.4 1.4 0 0 0 0 2l2.8 2.8a1.4 1.4 0 0 0 2 0l3.8-3.8m0-9.6 3.8-3.8a1.4 1.4 0 0 1 2 0l2.8 2.8a1.4 1.4 0 0 1 0 2L16.8 12m-1.2 3.6L14.2 17a1.4 1.4 0 0 1-2 0L7 11.8a1.4 1.4 0 0 1 0-2L9.8 7a1.4 1.4 0 0 1 2 0l5.2 5.2a1.4 1.4 0 0 1 0 2zm0 0L18 18"
		}
	],
	search: [
		{
			d: "m16 16 5 5m-3-10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z"
		}
	],
	sort: [
		{
			d: "M4 7h9m-6 5h6m-2 5h2m4-10v10l3-3"
		}
	],
} satisfies Record<string, SVGPath[]>;

export type AppIconName = keyof typeof APP_ICONS;
