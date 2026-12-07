const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const themeScript = fs.readFileSync(require.resolve('../public/theme.js'), 'utf8');

function mountTheme(savedTheme) {
    const values = new Map(savedTheme ? [['macha-theme', savedTheme]] : []);
    const documentEvents = {};
    const buttonEvents = {};
    const attributes = {};
    const label = { textContent: '' };
    const icon = { textContent: '' };
    const button = {
        querySelector(selector) {
            return selector === '[data-theme-label]' ? label : icon;
        },
        setAttribute(name, value) {
            attributes[name] = value;
        },
        addEventListener(name, callback) {
            buttonEvents[name] = callback;
        }
    };
    const document = {
        documentElement: { dataset: {} },
        addEventListener(name, callback) {
            documentEvents[name] = callback;
        },
        querySelectorAll() {
            return [button];
        }
    };
    const localStorage = {
        getItem(key) {
            return values.get(key) || null;
        },
        setItem(key, value) {
            values.set(key, value);
        }
    };

    vm.runInNewContext(themeScript, { document, localStorage });
    documentEvents.DOMContentLoaded();
    return { document, label, icon, attributes, buttonEvents, values };
}

test('theme starts in light mode and persists a switch to dark', () => {
    const theme = mountTheme(null);
    assert.equal(theme.document.documentElement.dataset.theme, 'light');
    assert.equal(theme.label.textContent, 'Switch to dark');
    assert.equal(theme.attributes['aria-pressed'], 'false');

    theme.buttonEvents.click();

    assert.equal(theme.document.documentElement.dataset.theme, 'dark');
    assert.equal(theme.values.get('macha-theme'), 'dark');
    assert.equal(theme.label.textContent, 'Switch to light');
    assert.equal(theme.attributes['aria-pressed'], 'true');
});

test('theme restores the saved dark mode and switches back to light', () => {
    const theme = mountTheme('dark');
    assert.equal(theme.document.documentElement.dataset.theme, 'dark');
    assert.equal(theme.icon.textContent, '☾');

    theme.buttonEvents.click();

    assert.equal(theme.document.documentElement.dataset.theme, 'light');
    assert.equal(theme.values.get('macha-theme'), 'light');
    assert.equal(theme.label.textContent, 'Switch to dark');
});
