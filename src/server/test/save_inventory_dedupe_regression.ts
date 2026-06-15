import { strict as assert } from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Config } from '../core/config';
import { JsonAdapter } from '../database/JsonAdapter';

async function withTempDatabase(test: (db: JsonAdapter, dataDir: string) => Promise<void>): Promise<void> {
    const originalDataDir = Config.DATA_DIR;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbr-inventory-'));

    try {
        (Config as { DATA_DIR: string }).DATA_DIR = dataDir;
        fs.mkdirSync(path.join(dataDir, 'data', 'saves'), { recursive: true });
        await test(new JsonAdapter(), dataDir);
    } finally {
        (Config as { DATA_DIR: string }).DATA_DIR = originalDataDir;
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
}

async function testSaveCollapsesDuplicateInventoryGears(): Promise<void> {
    await withTempDatabase(async (db) => {
        await db.saveCharacters(77, [
            {
                name: 'Neo',
                class: 'Mage',
                gender: 'Male',
                level: 1,
                xp: 0,
                inventoryGears: [
                    { gearID: 1177, tier: 1, runes: [0, 0, 0], colors: [0, 0] },
                    { gearID: 1177, tier: 1, runes: [5, 0, 0], colors: [1, 2] },
                    { gearID: 1177, tier: 2, runes: [0, 0, 0], colors: [0, 0] },
                    { gearID: 1181, tier: 1, runes: [0, 0, 0], colors: [0, 0] },
                    { gearID: 1181, tier: 1, runes: [0, 9, 0], colors: [3, 4] }
                ]
            }
        ]);

        const [character] = await db.loadCharacters(77);
        assert.deepEqual(character.inventoryGears, [
            { gearID: 1177, tier: 2, runes: [5, 0, 0], colors: [1, 2] },
            { gearID: 1181, tier: 1, runes: [0, 9, 0], colors: [3, 4] }
        ]);
    });
}

async function main(): Promise<void> {
    await testSaveCollapsesDuplicateInventoryGears();
    console.log('save_inventory_dedupe_regression: ok');
}

void main().catch((error) => {
    console.error('save_inventory_dedupe_regression: failed');
    console.error(error);
    process.exitCode = 1;
});
