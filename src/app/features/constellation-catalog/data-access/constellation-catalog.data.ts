import { httpResource } from "@angular/common/http";
import { Service } from "@angular/core";
import { satelliteDataUrl } from "../../../core/utils/satellite-data-url";
import { parseConstellationCatalogCsv } from "./parse-constellation-catalog-csv";

/**
 * Loads and validates the published constellation catalog.
 */
@Service()
export class ConstellationCatalogData {
    readonly catalog = httpResource.text(
        () => satelliteDataUrl("constellations.csv"),
        {
            defaultValue: [],
            parse: parseConstellationCatalogCsv
        }
    );
}
