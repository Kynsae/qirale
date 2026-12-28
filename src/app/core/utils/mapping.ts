const OBJECT_TYPE_LABELS = ["PAYLOAD", "ROCKET BODY", "DEBRIS", "UNKNOWN"] as const;

/** Maps a catalog object type code to the label shown in the result row. */
export function objectTypeLabel(objectType: number): string {
    return OBJECT_TYPE_LABELS[objectType] ?? "UNKNOWN";
}
