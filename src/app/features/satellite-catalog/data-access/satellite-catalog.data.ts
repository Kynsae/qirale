import { httpResource } from "@angular/common/http";
import { inject, Service } from "@angular/core";
import { ConstellationCatalogData } from "../../constellation-catalog/data-access/constellation-catalog.data";
import { parseSatelliteCsv, type SatelliteCatalogRecord } from "./parse-satellite-csv";
import { publicAssetUrl } from "../../../core/utils/public-asset-url";

/**
 * CONSTANTS
 */
const SATELLITE_CSV_PATH = "data/satellites/catalog.csv";

/**
 * Loads and validates the published satellite catalog.
 */
@Service()
export class SatelliteCatalogData {
    private readonly constellationCatalog = inject(ConstellationCatalogData);

    /**
     * RESOURCES
     */
    readonly catalog = httpResource.text<readonly SatelliteCatalogRecord[]>(
        () => publicAssetUrl(SATELLITE_CSV_PATH),
        {
            defaultValue: [],
            parse: parseSatelliteCsv
        }
    );

    readonly constellations = this.constellationCatalog.catalog;
}
