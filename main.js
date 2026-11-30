const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { Libxml } = require('node-libxml');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 860,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Диалог выбора файла
ipcMain.handle('pick-file', async (_event, { title, filters }) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title,
    properties: ['openFile'],
    filters
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

// Диалог выбора папки
ipcMain.handle('pick-directory', async (_event, { title }) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title,
    properties: ['openDirectory']
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

// Вспомогательная функция: подготовить пропатченную схему
function buildPatchedSchema(xsdMainPath, xsdImportedPath, processContents, skipImported) {
  let patched = fs.readFileSync(xsdMainPath, 'utf8');

  const hasImported = !skipImported;
  let pc = ['lax', 'strict', 'skip'].includes(processContents) ? processContents : 'lax';
  if (!hasImported) pc = 'skip';

  if (hasImported) {
    const importedAbs = path.resolve(xsdImportedPath).replace(/\\/g, '/');

    // 1) Патчим schemaLocation в xs:import на абсолютный путь
    patched = patched.replace(
      /(<xs:import[^>]*schemaLocation=")([^"]+)(")/g,
      (match, p1, p2, p3) => {
        if (path.isAbsolute(p2)) return match;
        return p1 + importedAbs + p3;
      }
    );

    // 2) Если xs:import нет — добавляем
    if (!/<xs:import/i.test(patched)) {
      patched = patched.replace(
        /(<xs:schema[^>]*>)/i,
        `$1\n  <xs:import namespace="urn:iso:std:iso:20022:tech:xsd:cbdc.555.001.01.SETAutoDCAWithdrawal" schemaLocation="${importedAbs}"/>`
      );
    }
  } else {
    // Вложенный XSD не проверяем — вырезаем xs:import,
    // чтобы node-libxml не пытался загрузить файл по относительному пути
    patched = patched.replace(/<xs:import\b[^>]*\/?>/gi, '');
  }

  // 3) Патчим processContents у всех xs:any
  patched = patched.replace(
    /(<xs:any\b[^>]*?processContents=")([^"]*)(")/g,
    (_m, p1, _old, p3) => p1 + pc + p3
  );
  patched = patched.replace(
    /<xs:any\b(?![^>]*processContents=)([^>]*?)(\/?)>/g,
    (_m, attrs, slash) => `<xs:any${attrs} processContents="${pc}"${slash}>`
  );

  return patched;
}

// Вспомогательная функция: валидировать один XML по одной XSD
function validateSingle(xsdPath, xmlPath, processContents, skipImported, importedPath) {
  let tempXsdPath = null;
  try {
    const patched = buildPatchedSchema(xsdPath, importedPath, processContents, skipImported);
    tempXsdPath = path.join(
      app.getPath('temp'),
      `patched_${Date.now()}_${Math.random().toString(36).slice(2)}.xsd`
    );
    fs.writeFileSync(tempXsdPath, patched, 'utf8');

    const libxml = new Libxml();
    libxml.loadSchemas([tempXsdPath]);

    if (Array.isArray(libxml.schemasLoadedErrors) && libxml.schemasLoadedErrors.length > 0) {
      return {
        ok: false,
        errors: libxml.schemasLoadedErrors.map(e => e.message || e.toString())
      };
    }

    const xmlLoaded = libxml.loadXml(xmlPath);
    if (!xmlLoaded) {
      const errs = Array.isArray(libxml.wellformedErrors)
        ? libxml.wellformedErrors.map(e => e.message || e.toString())
        : [];
      return { ok: false, errors: errs.length ? errs : ['XML не well-formed'] };
    }

    const validationResult = libxml.validateAgainstSchemas();
    if (validationResult === null) {
      return { ok: false, errors: ['Схема не была корректно загружена для валидации'] };
    }

    // --- Безопасная обработка validationSchemaErrors ---
    const rawErrors = libxml.validationSchemaErrors;
    const errs = Array.isArray(rawErrors)
      ? rawErrors.map(e => e.message || e.toString())
      : [];

    // Если ошибок нет, но валидация не прошла — даём общую ошибку
    if (!validationResult && errs.length === 0) {
      return { ok: false, errors: ['XML не прошёл валидацию по схеме (детали ошибок недоступны)'] };
    }

    return { ok: errs.length === 0, errors: errs };
  } catch (e) {
    return { ok: false, errors: [`Внутренняя ошибка: ${e.message}`] };
  } finally {
    if (tempXsdPath && fs.existsSync(tempXsdPath)) {
      try { fs.unlinkSync(tempXsdPath); } catch (e) { /* ignore */ }
    }
  }
}

// Одиночная валидация
ipcMain.handle('validate', async (_event, { xsdMain, xsdImported, xmlFile, processContents, skipImported }) => {
  try {
    if (!xsdMain) return { ok: false, errors: ['Не указан файл: Основной XSD'] };
    if (!fs.existsSync(xsdMain)) return { ok: false, errors: [`Файл не найден: ${xsdMain}`] };
    if (!xmlFile) return { ok: false, errors: ['Не указан файл: XML'] };
    if (!fs.existsSync(xmlFile)) return { ok: false, errors: [`Файл не найден: ${xmlFile}`] };

    const hasImported = !skipImported;
    if (hasImported) {
      if (!xsdImported) return { ok: false, errors: ['Не указан файл: Вложенный XSD'] };
      if (!fs.existsSync(xsdImported)) return { ok: false, errors: [`Файл не найден: ${xsdImported}`] };
    }

    return validateSingle(xsdMain, xmlFile, processContents, skipImported, xsdImported);
  } catch (e) {
    return { ok: false, errors: [`Внутренняя ошибка: ${e.message}`] };
  }
});

// Массовая валидация
ipcMain.handle('validate-bulk', async (_event, { xsdDir, xmlDir }) => {
  try {
    if (!xsdDir || !fs.existsSync(xsdDir)) {
      return { ok: false, errors: [`Папка с XSD не найдена: ${xsdDir}`] };
    }
    if (!xmlDir || !fs.existsSync(xmlDir)) {
      return { ok: false, errors: [`Папка с XML не найдена: ${xmlDir}`] };
    }

    // Собираем XSD в папке (по базовому имени без расширения)
    const xsdFiles = fs.readdirSync(xsdDir)
      .filter(f => f.toLowerCase().endsWith('.xsd'))
      .map(f => ({ name: f, base: path.basename(f, path.extname(f)), full: path.join(xsdDir, f) }));

    const xsdByBase = new Map(xsdFiles.map(x => [x.base.toLowerCase(), x]));

    // Собираем XML в папке
    const xmlFiles = fs.readdirSync(xmlDir)
      .filter(f => f.toLowerCase().endsWith('.xml'))
      .map(f => ({ name: f, full: path.join(xmlDir, f) }))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (xmlFiles.length === 0) {
      return { ok: false, errors: [`В папке нет XML-файлов: ${xmlDir}`] };
    }

    const results = [];

    for (const xml of xmlFiles) {
      const base = path.basename(xml.name, path.extname(xml.name)).toLowerCase();
      const xsd = xsdByBase.get(base);

      if (!xsd) {
        results.push({
          xmlFile: xml.name,
          xsdFile: null,
          errors: [`Не найден XSD с именем "${base}.xsd" в папке XSD`]
        });
        continue;
      }

      // В массовом режиме вложенный XSD не используется, processContents = skip
      const r = validateSingle(xsd.full, xml.full, 'skip', true, null);
      results.push({
        xmlFile: xml.name,
        xsdFile: xsd.name,
        errors: r.errors
      });
    }

    return { ok: true, files: results };
  } catch (e) {
    return { ok: false, errors: [`Внутренняя ошибка: ${e.message}`] };
  }
});