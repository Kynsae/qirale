import { httpResource } from "@angular/common/http";
import { Service } from "@angular/core";
import type { Satellite } from "../../../core/models/satellite/satellite.model";
import { parseSatelliteCsv } from "./parse-satellite-csv";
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
    /**
     * RESOURCES
     */
    readonly catalog = httpResource.text<readonly Satellite[]>(
        () => publicAssetUrl(SATELLITE_CSV_PATH),
        {
            defaultValue: [],
            parse: parseSatelliteCsv
        }
    );
}
