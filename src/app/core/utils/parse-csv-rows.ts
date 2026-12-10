/**
 * Parse CSV records, including escaped quotes and line breaks inside quoted fields.
 */
export function parseCsvRows(csv: string): string[][] {
    if (!csv.includes('"')) {
        const lines = csv.split(/\r\n|\n|\r/);
        if (lines[lines.length - 1] === "") lines.pop();
        return lines.map((line) => line.split(","));
    }

    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let insideQuotes = false;
    let afterQuote = false;

    /**
     * Adds the current CSV field to the parsed row.
     */
    const finishField = (): void => {
        row.push(field);
        field = "";
        afterQuote = false;
    };

    /**
     * Adds the completed CSV row to the result.
     */
    const finishRow = (): void => {
        finishField();
        rows.push(row);
        row = [];
    };

    for (let index = 0; index < csv.length; index += 1) {
        const character = csv[index]!;

        if (insideQuotes) {
            if (character === '"' && csv[index + 1] === '"') {
                field += '"';
                index += 1;
            } else if (character === '"') {
                insideQuotes = false;
                afterQuote = true;
            } else {
                field += character;
            }
            continue;
        }

        if (afterQuote) {
            if (character === ",") {
                finishField();
            } else if (character === "\n" || character === "\r") {
                finishRow();
                if (character === "\r" && csv[index + 1] === "\n") index += 1;
            } else if (character !== " " && character !== "\t") {
                throw new Error("The CSV contains unexpected text after a quoted field.");
            }
        } else if (character === ",") {
            finishField();
        } else if (character === "\n" || character === "\r") {
            finishRow();
            if (character === "\r" && csv[index + 1] === "\n") index += 1;
        } else if (character === '"') {
            if (field.length > 0) {
                throw new Error("The CSV contains a quote inside an unquoted field.");
            }
            insideQuotes = true;
        } else {
            field += character;
        }
    }

    if (insideQuotes) throw new Error("The CSV contains an unterminated quoted field.");
    if (afterQuote || field.length > 0 || row.length > 0) {
        finishField();
        rows.push(row);
    }

    return rows;
}
