/** 
 * Maps a catalog object type code to the label shown in the result row. 
 * @param objectType
 */
export function objectTypeLabel(objectType: number): string {
    switch (objectType) {
        case 0:
            return 'PAYLOAD';
        case 1:
            return 'ROCKET BODY';
        case 2:
            return 'DEBRIS';
        case 3:
            return 'UNKNOWN';
        case 4:
            return 'OTHER';
        default:
            return 'UNKNOWN';
    }
}