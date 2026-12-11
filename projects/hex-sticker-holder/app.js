// Hex Sticker Holder: form controls, lid artwork, and STL export.
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { LiveModelViewer } from './viewer.js';
import {
    buildHolderModel,
    depthForStickerCapacity,
    disposeHolderModel,
    DEFAULT_LID_TOLERANCE,
    hasFilledSvgShape,
    INSIDE_WIDTH,
    isComplexSvgForPrint,
    LID_PLUG_HEIGHT,
    MAX_LID_TOLERANCE,
    MIN_LID_TOLERANCE,
    makePrintableExportModel,
    makeLogoModifierExportModel,
    STICKER_CAPACITIES,
    stickerStackHeight,
} from './holder-model.js';

const CATALOG_URL = 'https://api.github.com/repos/rstudio/hex-stickers/contents/SVG?ref=main';
const CELL_MIN = 1.8;
const CELL_MAX = 8;

const state = {
    stickerCapacity: 50,
    cellWidth: 3.9,
    embossed: false,
    texture: true,
    fingerNotch: true,
    lidTolerance: DEFAULT_LID_TOLERANCE,
    part: 'both',
    logoSvg: null,
    logoScale: 1,
    logoX: 0,
    logoZ: 0,
    logoRotation: 0,
    logoForegroundOnly: false,
    logoName: null,
    assembled: false,
    resetToken: 0,
    isExporting: false,
    status: '',
};

const catalog = { state: 'idle', logos: [], query: '' };

const $ = (selector) => document.querySelector(selector);
const els = {
    viewer: $('#hh-viewer'),
    loading: $('#hh-viewer-loading'),
    capacity: document.querySelectorAll('input[name="capacity"]'),
    texture: $('#hh-texture'),
    textureOptions: $('#hh-texture-options'),
    cellRange: $('#hh-cell-range'),
    cellNumber: $('#hh-cell-number'),
    style: document.querySelectorAll('input[name="style"]'),
    toleranceRange: $('#hh-tolerance-range'),
    toleranceNumber: $('#hh-tolerance-number'),
    notch: $('#hh-notch'),
    upload: $('#hh-upload'),
    uploadLabel: $('#hh-upload-label'),
    browse: $('#hh-browse'),
    logoDetails: $('#hh-logo-details'),
    logoName: $('#hh-logo-name'),
    logoRemove: $('#hh-logo-remove'),
    part: document.querySelectorAll('input[name="part"]'),
    download: $('#hh-download'),
    downloadLabel: $('#hh-download-label'),
    status: $('#hh-status'),
    assemble: $('#hh-assemble'),
    assembleLabel: $('#hh-assemble-label'),
    reset: $('#hh-reset'),
    dialog: $('#hh-catalog'),
    dialogClose: $('#hh-catalog-close'),
    search: $('#hh-catalog-search'),
    catalogBody: $('#hh-catalog-body'),
};

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function holderConfig() {
    return {
        depth: depthForStickerCapacity(state.stickerCapacity),
        cellWidth: state.cellWidth,
        embossed: state.embossed,
        texture: state.texture,
        fingerNotch: state.fingerNotch,
        lidTolerance: state.lidTolerance,
        part: state.part,
        logoSvg: state.logoSvg,
        logoScale: state.logoScale,
        logoX: state.logoX,
        logoZ: state.logoZ,
        logoRotation: state.logoRotation,
        logoForegroundOnly: state.logoForegroundOnly,
    };
}

let viewer = null;

function setState(patch) {
    Object.assign(state, patch);
    render();
}

function render() {
    for (const input of els.capacity) input.checked = Number(input.value) === state.stickerCapacity;
    els.texture.checked = state.texture;
    els.textureOptions.hidden = !state.texture;
    els.cellRange.value = String(state.cellWidth);
    if (document.activeElement !== els.cellNumber) els.cellNumber.value = state.cellWidth.toFixed(1);
    for (const input of els.style) input.checked = input.value === (state.embossed ? 'raised' : 'engraved');
    els.toleranceRange.value = String(state.lidTolerance);
    if (document.activeElement !== els.toleranceNumber) els.toleranceNumber.value = state.lidTolerance.toFixed(1);
    els.notch.checked = state.fingerNotch;
    els.uploadLabel.textContent = state.logoSvg ? 'Replace SVG' : 'Upload SVG';
    els.logoDetails.hidden = !state.logoSvg;
    els.logoName.textContent = state.logoName ?? 'SVG logo';
    for (const input of els.part) input.checked = input.value === state.part;
    els.download.disabled = state.isExporting;
    els.download.setAttribute('aria-busy', String(state.isExporting));
    els.downloadLabel.textContent = state.isExporting ? 'Preparing STL…' : 'Download STL';
    els.status.textContent = state.status;
    els.assemble.hidden = state.part !== 'both';
    els.assemble.setAttribute('aria-pressed', String(state.assembled));
    els.assembleLabel.textContent = state.assembled ? 'Take apart' : 'Assemble';
    viewer?.update({ ...holderConfig(), assembled: state.assembled, resetToken: state.resetToken });
}

// --- Controls -------------------------------------------------------------

for (const input of els.capacity) {
    input.addEventListener('change', () => setState({ stickerCapacity: Number(input.value), status: '' }));
}
els.texture.addEventListener('change', () => {
    const texture = els.texture.checked;
    setState({ texture, embossed: texture ? state.embossed : false, status: '' });
});
els.cellRange.addEventListener('input', () => setState({ cellWidth: Number(els.cellRange.value), status: '' }));
els.cellNumber.addEventListener('input', () => {
    const next = els.cellNumber.valueAsNumber;
    if (Number.isFinite(next)) setState({ cellWidth: clamp(next, CELL_MIN, CELL_MAX), status: '' });
});
els.cellNumber.addEventListener('blur', () => { els.cellNumber.value = state.cellWidth.toFixed(1); });
for (const input of els.style) {
    input.addEventListener('change', () => setState({ embossed: input.value === 'raised', status: '' }));
}
els.toleranceRange.addEventListener('input', () => setState({ lidTolerance: Number(els.toleranceRange.value), status: '' }));
els.toleranceNumber.addEventListener('input', () => {
    const next = els.toleranceNumber.valueAsNumber;
    if (Number.isFinite(next)) setState({ lidTolerance: clamp(next, MIN_LID_TOLERANCE, MAX_LID_TOLERANCE), status: '' });
});
els.toleranceNumber.addEventListener('blur', () => { els.toleranceNumber.value = state.lidTolerance.toFixed(1); });
els.notch.addEventListener('change', () => setState({ fingerNotch: els.notch.checked, status: '' }));
for (const input of els.part) {
    input.addEventListener('change', () => {
        const part = input.value;
        setState({ part, assembled: part === 'both' ? state.assembled : false, status: '' });
    });
}
els.assemble.addEventListener('click', () => setState({ assembled: !state.assembled }));
els.reset.addEventListener('click', () => setState({ resetToken: state.resetToken + 1 }));

// --- Lid artwork ----------------------------------------------------------

const clearedLogo = { logoSvg: null, logoName: null, logoScale: 1, logoX: 0, logoZ: 0, logoRotation: 0, logoForegroundOnly: false };

function setLidArtwork(svg, name, foregroundOnly = false) {
    if (!/<svg[\s>]/i.test(svg)) {
        setState({ status: 'That file is not a valid SVG.' });
        return false;
    }
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    if (parsed.querySelector('parsererror')) {
        setState({ status: 'That SVG could not be read.' });
        return false;
    }
    if (!hasFilledSvgShape(svg)) {
        setState({ status: 'Use an SVG with at least one filled shape.' });
        return false;
    }
    const detailNotice = foregroundOnly && isComplexSvgForPrint(svg)
        ? ' Its smallest details were simplified for a reliable 0.2 mm print modifier.'
        : '';
    setState({
        ...clearedLogo,
        logoSvg: svg,
        logoName: name,
        logoForegroundOnly: foregroundOnly,
        assembled: state.part === 'both' ? true : state.assembled,
        status: foregroundOnly
            ? `Catalog logo added with its badge background removed.${detailNotice} Select it in the assembled preview to position it.`
            : `Logo added.${detailNotice} Select it in the assembled preview to position it.`,
    });
    return true;
}

els.upload.addEventListener('change', () => {
    const file = els.upload.files?.[0];
    els.upload.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.svg') || file.size > 500_000) {
        setState({ status: 'Choose an SVG logo smaller than 500 KB.' });
        return;
    }
    const reader = new FileReader();
    reader.onload = () => setLidArtwork(typeof reader.result === 'string' ? reader.result : '', file.name);
    reader.readAsText(file);
});
els.logoRemove.addEventListener('click', () => setState({ ...clearedLogo, status: '' }));

// --- Logo catalog (rstudio/hex-stickers) -----------------------------------

function renderCatalog() {
    const body = els.catalogBody;
    body.replaceChildren();
    body.setAttribute('aria-busy', String(catalog.state === 'loading' || catalog.state === 'idle'));
    if (catalog.state === 'loading' || catalog.state === 'idle') {
        const message = document.createElement('p');
        message.className = 'hh-catalog-message';
        message.textContent = 'Loading logos…';
        body.append(message);
        return;
    }
    if (catalog.state === 'error') {
        const message = document.createElement('div');
        message.className = 'hh-catalog-message';
        const text = document.createElement('p');
        text.textContent = 'The collection could not be loaded.';
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'hh-button hh-button-secondary';
        retry.textContent = 'Try again';
        retry.addEventListener('click', () => loadCatalog(true));
        message.append(text, retry);
        body.append(message);
        return;
    }
    const query = catalog.query.trim().toLowerCase();
    const visible = catalog.logos.filter((logo) => logo.name.toLowerCase().includes(query));
    if (!visible.length) {
        const message = document.createElement('p');
        message.className = 'hh-catalog-message';
        message.textContent = 'No matching logos.';
        body.append(message);
        return;
    }
    const grid = document.createElement('ul');
    grid.className = 'hh-catalog-grid';
    for (const logo of visible) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'hh-catalog-item';
        const thumb = document.createElement('span');
        thumb.className = 'hh-catalog-thumb';
        const img = document.createElement('img');
        img.src = logo.url;
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        thumb.append(img);
        const label = document.createElement('span');
        label.className = 'hh-catalog-name';
        label.textContent = logo.name.replace(/\.svg$/i, '');
        button.append(thumb, label);
        button.addEventListener('click', () => chooseCatalogLogo(logo));
        item.append(button);
        grid.append(item);
    }
    body.append(grid);
}

async function loadCatalog(force = false) {
    if (!force && (catalog.state === 'ready' || catalog.state === 'loading')) return;
    catalog.state = 'loading';
    renderCatalog();
    try {
        const response = await fetch(CATALOG_URL, { headers: { Accept: 'application/vnd.github+json' } });
        if (!response.ok) throw new Error('The collection could not be loaded.');
        const items = await response.json();
        if (!Array.isArray(items)) throw new Error('The collection response was not valid.');
        catalog.logos = items
            .filter((item) => item && typeof item === 'object'
                && typeof item.name === 'string'
                && typeof item.download_url === 'string'
                && item.type === 'file'
                && item.name.toLowerCase().endsWith('.svg'))
            .map((item) => ({ name: item.name, url: item.download_url }))
            .sort((a, b) => a.name.localeCompare(b.name));
        catalog.state = 'ready';
    }
    catch (error) {
        console.error(error);
        catalog.state = 'error';
    }
    renderCatalog();
}

async function chooseCatalogLogo(logo) {
    setState({ status: `Loading ${logo.name}…` });
    try {
        const response = await fetch(logo.url);
        if (!response.ok) throw new Error('The selected SVG could not be loaded.');
        const svg = await response.text();
        if (setLidArtwork(svg, logo.name, true)) els.dialog.close();
    }
    catch (error) {
        console.error(error);
        setState({ status: 'The selected SVG could not be loaded.' });
    }
}

els.browse.addEventListener('click', () => {
    els.dialog.showModal();
    renderCatalog();
    loadCatalog();
});
els.dialogClose.addEventListener('click', () => els.dialog.close());
els.dialog.addEventListener('click', (event) => {
    if (event.target === els.dialog) els.dialog.close();
});
els.search.addEventListener('input', () => {
    catalog.query = els.search.value;
    renderCatalog();
});

// --- STL export -------------------------------------------------------------

function saveStl(data, filename) {
    const url = URL.createObjectURL(new Blob([data.buffer], { type: 'model/stl' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function checkStl(data, message) {
    const triangles = data.getUint32(80, true);
    if (triangles === 0 || data.byteLength !== 84 + triangles * 50) throw new Error(message);
    return triangles;
}

async function downloadStl() {
    if (state.isExporting) return;
    setState({ isExporting: true, status: 'Preparing your STL…' });
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const config = holderConfig();
    const { part, stickerCapacity } = state;
    let model = null;
    let printableModel = null;
    let logoModel = null;
    try {
        // Keep the holder and lid as one mesh each. The color modifier remains
        // a separate, aligned file for slicers that support multi-color prints.
        model = buildHolderModel({ ...config, logoSvg: null }, { arrangement: 'print', preview: false });
        printableModel = await makePrintableExportModel(model);
        if (!printableModel.children.length) throw new Error('The printable model is empty.');
        // Three.js is Y-up; STL/slicer convention is Z-up.
        printableModel.rotation.x = Math.PI / 2;
        printableModel.updateMatrixWorld(true);
        const exporter = new STLExporter();
        const data = exporter.parse(printableModel, { binary: true });
        const triangleCount = checkStl(data, 'The exported STL is incomplete.');
        saveStl(data, `hex-sticker-holder-${part}-${stickerCapacity}-stickers.stl`);

        let modifierTriangleCount = 0;
        if (config.logoSvg && part !== 'body') {
            // Match the selected print layout. In a body + lid export the lid is
            // deliberately offset from the body, so the modifier must keep that
            // same world transform for slicers to import it in the right place.
            logoModel = buildHolderModel(config, { arrangement: 'print', preview: false });
            const modifierModel = makeLogoModifierExportModel(logoModel);
            if (!modifierModel) throw new Error('The SVG does not contain a filled shape that can be exported.');
            modifierModel.rotation.x = Math.PI / 2;
            modifierModel.updateMatrixWorld(true);
            const modifierData = exporter.parse(modifierModel, { binary: true });
            modifierTriangleCount = checkStl(modifierData, 'The logo modifier STL is incomplete.');
            saveStl(modifierData, 'hex-sticker-holder-lid-logo-modifier.stl');
        }
        const modifierSummary = modifierTriangleCount ? ` + ${modifierTriangleCount.toLocaleString()} logo modifier triangles` : '';
        state.status = `Downloaded ${triangleCount.toLocaleString()} holder triangles${modifierSummary}.`;
    }
    catch (error) {
        console.error(error);
        state.status = error instanceof Error ? error.message : 'The STL could not be created.';
    }
    finally {
        if (printableModel) disposeHolderModel(printableModel);
        if (model) disposeHolderModel(model);
        if (logoModel) disposeHolderModel(logoModel);
        setState({ isExporting: false });
    }
}
els.download.addEventListener('click', () => { downloadStl(); });

// --- Agent tool (WebMCP), where the browser offers one ----------------------

function registerModelContextTool() {
    const context = document.modelContext;
    if (!context?.registerTool) return;
    const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
    const isPart = (value) => value === 'body' || value === 'lid' || value === 'both';
    Promise.resolve(context.registerTool({
        name: 'configure_sticker_holder',
        title: 'Configure hex sticker holder',
        description: 'Set the sticker capacity, honeycomb finish, lid fit adjustment, output parts, and visible arrangement. The inside width is fixed at 46 mm.',
        inputSchema: {
            type: 'object',
            properties: {
                stickerCapacity: { type: 'number', enum: [...STICKER_CAPACITIES], description: 'Number of stickers the holder should fit.' },
                cellWidth: { type: 'number', minimum: CELL_MIN, maximum: CELL_MAX, description: 'Honeycomb flat-to-flat width in millimetres.' },
                embossed: { type: 'boolean', description: 'Raise the honeycomb cells instead of engraving them.' },
                texture: { type: 'boolean', description: 'Show and export the honeycomb texture.' },
                fingerNotch: { type: 'boolean', description: 'Add a thumb-width recess under one lid edge.' },
                lidTolerance: { type: 'number', minimum: MIN_LID_TOLERANCE, maximum: MAX_LID_TOLERANCE, description: 'Lid fit adjustment in millimetres on each side of the plug. Negative values tighten the fit; positive values loosen it.' },
                part: { type: 'string', enum: ['body', 'lid', 'both'] },
                assembled: { type: 'boolean', description: 'Show the lid seated on the holder. This does not affect the print layout.' },
            },
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false },
        execute(input) {
            if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Configuration must be an object.');
            const allowed = ['stickerCapacity', 'cellWidth', 'embossed', 'texture', 'fingerNotch', 'lidTolerance', 'part', 'assembled'];
            const next = Object.fromEntries(allowed.map((key) => [key, key in input ? input[key] : state[key]]));
            if (!STICKER_CAPACITIES.includes(next.stickerCapacity)) throw new Error('stickerCapacity must be 25, 50, 75, or 100.');
            if (!isNumber(next.cellWidth) || next.cellWidth < CELL_MIN || next.cellWidth > CELL_MAX) throw new Error('cellWidth must be between 1.8 and 8 mm.');
            if (!isNumber(next.lidTolerance) || next.lidTolerance < MIN_LID_TOLERANCE || next.lidTolerance > MAX_LID_TOLERANCE) throw new Error(`lidTolerance must be between ${MIN_LID_TOLERANCE} and ${MAX_LID_TOLERANCE} mm.`);
            if (typeof next.texture !== 'boolean' || typeof next.embossed !== 'boolean' || typeof next.fingerNotch !== 'boolean' || typeof next.assembled !== 'boolean' || !isPart(next.part)) {
                throw new Error('The supplied finish or output selection is invalid.');
            }
            if (!next.texture) next.embossed = false;
            if (next.part !== 'both') next.assembled = false;
            setState({ ...next, status: '' });
            return {
                ...next,
                stickerStackHeight: stickerStackHeight(next.stickerCapacity),
                lidIntrusion: LID_PLUG_HEIGHT,
                interiorDepth: depthForStickerCapacity(next.stickerCapacity),
                insideWidth: INSIDE_WIDTH,
            };
        },
    })).catch(console.error);
}

// --- Start -------------------------------------------------------------------

try {
    viewer = new LiveModelViewer(els.viewer, {
        onLogoTransformChange: ({ x, z, scale, rotation }) => setState({ logoX: x, logoZ: z, logoScale: scale, logoRotation: rotation, status: '' }),
        onLogoRemove: () => setState({ ...clearedLogo, status: 'Logo removed.' }),
    });
}
catch (error) {
    console.error(error);
    els.loading.textContent = 'The 3D preview needs WebGL, which this browser could not start. You can still download the STL.';
}
render();
if (viewer) els.loading.hidden = true;
registerModelContextTool();
