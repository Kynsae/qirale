import { httpResource } from "@angular/common/http";
import { Service } from "@angular/core";
import { publicAssetUrl } from "../../../core/utils/public-asset-url";
import { parseConstellationCatalogCsv } from "./parse-constellation-catalog-csv";

/**
 * Loads and validates the published constellation catalog.
 */
@Service()
export class ConstellationCatalogData {
    readonly catalog = httpResource.text(
        () => publicAssetUrl("data/satellites/constellations.csv"),
        {
            defaultValue: [],
            parse: parseConstellationCatalogCsv
        }
    );
}
