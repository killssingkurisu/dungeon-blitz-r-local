import { strict as assert } from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Config } from '../core/config';
import { JsonAdapter } from '../database/JsonAdapter';

type StoredAccount = {
    email: string;
    user_id: number;
    password?: string;
    password_hash?: string;
    password_salt?: string;
    password_iterations?: number;
    password_digest?: string;
    password_confirmed?: boolean;
    password_protocol?: string;
};

function readAccounts(dataDir: string): StoredAccount[] {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'data', 'Accounts.json'), 'utf8'));
}

async function withTempDatabase(test: (db: JsonAdapter, dataDir: string) => Promise<void>): Promise<void> {
    const originalDataDir = Config.DATA_DIR;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbr-auth-'));

    try {
        (Config as { DATA_DIR: string }).DATA_DIR = dataDir;
        fs.mkdirSync(path.join(dataDir, 'data', 'saves'), { recursive: true });
        await test(new JsonAdapter(), dataDir);
    } finally {
        (Config as { DATA_DIR: string }).DATA_DIR = originalDataDir;
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
}

async function testNewAccountsConfirmFirstLoginCredential(): Promise<void> {
    await withTempDatabase(async (db, dataDir) => {
        const created = await db.createAccount('Player@Example.com', 'create-flow-credential');
        assert.deepEqual(created, { ok: true, userId: 1, created: true });

        const accounts = readAccounts(dataDir);
        assert.equal(accounts.length, 1);
        assert.equal(accounts[0].email, 'player@example.com');
        assert.equal(accounts[0].password, undefined);
        assert.equal(typeof accounts[0].password_hash, 'string');
        assert.equal(typeof accounts[0].password_salt, 'string');
        assert.equal(accounts[0].password_digest, 'pbkdf2-sha256');
        assert.equal(accounts[0].password_iterations, 120000);
        assert.equal(accounts[0].password_confirmed, false);
        assert.equal(accounts[0].password_protocol, 'fixed-login-challenge-v1');
        assert.equal(fs.existsSync(path.join(dataDir, 'data', 'saves', '1.json')), true);

        assert.deepEqual(await db.authenticateAccount('player@example.com', 'login-flow-credential'), {
            ok: true,
            userId: 1,
            passwordUpgraded: true
        });
        assert.equal(readAccounts(dataDir)[0].password_confirmed, true);

        assert.deepEqual(await db.authenticateAccount('player@example.com', 'login-flow-credential'), {
            ok: true,
            userId: 1
        });
        assert.deepEqual(await db.authenticateAccount('player@example.com', 'wrong-password'), {
            ok: false,
            reason: 'invalid-password'
        });
    });
}

async function testLegacyAccountPasswordUpgrade(): Promise<void> {
    await withTempDatabase(async (db, dataDir) => {
        fs.writeFileSync(
            path.join(dataDir, 'data', 'Accounts.json'),
            JSON.stringify([{ email: 'legacy@example.com', user_id: 42 }], null, 2)
        );

        assert.deepEqual(await db.authenticateAccount('legacy@example.com', 'first-password'), {
            ok: true,
            userId: 42,
            passwordUpgraded: true
        });

        const upgraded = readAccounts(dataDir)[0];
        assert.equal(upgraded.password, undefined);
        assert.equal(typeof upgraded.password_hash, 'string');
        assert.equal(upgraded.password_confirmed, true);
        assert.equal(upgraded.password_protocol, 'fixed-login-challenge-v1');

        assert.deepEqual(await db.authenticateAccount('legacy@example.com', 'wrong-password'), {
            ok: false,
            reason: 'invalid-password'
        });
        assert.deepEqual(await db.createAccount('legacy@example.com', 'first-password'), {
            ok: true,
            userId: 42
        });
        assert.deepEqual(await db.createAccount('legacy@example.com', 'wrong-password'), {
            ok: false,
            reason: 'invalid-password'
        });
    });
}

async function testMissingCredentialsAreRejected(): Promise<void> {
    await withTempDatabase(async (db) => {
        assert.deepEqual(await db.createAccount('', 'secret-password'), {
            ok: false,
            reason: 'missing-email'
        });
        assert.deepEqual(await db.createAccount('player@example.com', ''), {
            ok: false,
            reason: 'missing-password'
        });
        assert.deepEqual(await db.authenticateAccount('missing@example.com', 'secret-password'), {
            ok: false,
            reason: 'not-found'
        });
    });
}

async function main(): Promise<void> {
    await testNewAccountsConfirmFirstLoginCredential();
    await testLegacyAccountPasswordUpgrade();
    await testMissingCredentialsAreRejected();
    console.log('account_password_auth_regression: ok');
}

void main();
