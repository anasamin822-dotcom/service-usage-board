import { createServer } from 'node:http';
import { cleanRows, dateRange, loadRawRows } from './data.js';
import { createHandler } from './app.js';
const port = Number(process.env.PORT ?? 8787);
const dataPath = process.env.DATA_PATH;
let rows;
let quality;
try {
    const raw = loadRawRows(dataPath);
    const cleaned = cleanRows(raw);
    rows = cleaned.rows;
    quality = cleaned.quality;
}
catch (error) {
    console.error('Could not read the usage data:', error instanceof Error ? error.message : error);
    process.exit(1);
}
const server = createServer(createHandler(rows, quality));
server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
        console.error(`Port ${port} is already in use. Try: PORT=8788 npm start`);
    }
    else {
        console.error(error);
    }
    process.exit(1);
});
server.listen(port, () => {
    const range = dateRange(rows);
    console.log(`service-usage-board  →  http://localhost:${port}`);
    console.log(`${rows.length} clean rows from ${quality.rawRows} raw, ${range?.from} to ${range?.to}`);
    console.log(`${quality.notes.length} data fixes recorded; open the page footer to see them.`);
});
