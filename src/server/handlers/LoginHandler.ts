import { Client } from '../core/Client';
import { BitReader } from '../network/protocol/bitReader';
import { BitBuffer } from '../network/protocol/bitBuffer';
import { Config } from '../core/config';
import * as crypto from 'crypto';
import { JsonAdapter } from '../database/JsonAdapter';
import { AccountAuthFailureReason, AccountAuthResult } from '../database/Database';

const db = new JsonAdapter();
const FIXED_LOGIN_SID = 0;

export class LoginHandler {
    private static getAuthFailureMessage(reason: AccountAuthFailureReason): string {
        switch (reason) {
            case 'not-found':
                return 'Account not found';
            case 'invalid-password':
                return 'Invalid password';
            case 'missing-email':
                return 'Email is required';
            case 'missing-password':
                return 'Password is required';
            default:
                return 'Login failed';
        }
    }

    private static async completeSuccessfulLogin(
        client: Client,
        email: string,
        result: Extract<AccountAuthResult, { ok: true }>
    ): Promise<void> {
        client.userId = result.userId;
        client.account = { email, user_id: result.userId };
        client.authenticated = true;
        client.characters = await db.loadCharacters(result.userId);

        LoginHandler.sendCharacterList(client);
    }

    static async handleLoginVersion(client: Client, data: Buffer): Promise<void> {
        // 0x11
        await client.resetForLoginCycle('login version');

        const br = new BitReader(data);
        const version = br.readMethod9();
        
        // The legacy client derives the submitted credential from this challenge.
        // Keep it stable so the JSON-backed server can verify repeat logins.
        const sid = FIXED_LOGIN_SID;
        const secret = Buffer.from(Config.SECRET, 'hex');
        const sidBytes = Buffer.alloc(2);
        sidBytes.writeUInt16BE(sid);

        const digest = crypto.createHash('md5').update(Buffer.concat([sidBytes, secret])).digest('hex').substring(0, 12);
        const challenge = `${sid.toString(16).padStart(4, '0')}${digest}`;
        client.challengeStr = challenge;

        console.log(`[Login] Version: ${version}, Challenge: ${challenge}`);

        // Send 0x12
        // payload = len(utf_bytes) + utf_bytes
        // packet = 0x12 + len(payload) + payload
        // But logic says: "payload = struct.pack('>H', len(utf_bytes)) + utf_bytes"
        
        const challengeBuf = Buffer.from(challenge, 'utf-8');
        const payload = Buffer.alloc(2 + challengeBuf.length);
        payload.writeUInt16BE(challengeBuf.length, 0);
        challengeBuf.copy(payload, 2);

        client.send(0x12, payload);
    }

    static async handleLoginCreate(client: Client, data: Buffer): Promise<void> {
        // 0x13
        await client.resetForLoginCycle('login create');

        const br = new BitReader(data);
        const fbId = br.readMethod26();
        const kongId = br.readMethod26();
        const email = br.readMethod26().trim().toLowerCase();
        const password = br.readMethod26();
        const legacyKey = br.readMethod26();

        console.log(`[Login] Create Account: ${email}`);
        
        const result = await db.createAccount(email, password);
        if (!result.ok) {
            LoginHandler.sendPopup(client, LoginHandler.getAuthFailureMessage(result.reason), true);
            return;
        }

        await LoginHandler.completeSuccessfulLogin(client, email, result);
    }

    static async handleLoginAuthenticate(client: Client, data: Buffer): Promise<void> {
        // 0x14
        await client.resetForLoginCycle('login authenticate');

        const br = new BitReader(data);
        const fbId = br.readMethod26();
        const kongId = br.readMethod26();
        const email = br.readMethod26().trim().toLowerCase();
        const encPassword = br.readMethod26();
        const legacyKey = br.readMethod26();

        console.log(`[Login] Authenticate: ${email}`);

        const result = await db.authenticateAccount(email, encPassword);
        if (!result.ok) {
            LoginHandler.sendPopup(client, LoginHandler.getAuthFailureMessage(result.reason), true);
            return;
        }

        await LoginHandler.completeSuccessfulLogin(client, email, result);
    }

    static sendCharacterList(client: Client): void {
        const bb = new BitBuffer();
        const maxChars = 8;
        const charCount = client.characters.length;

        if (client.userId === null) {
            console.error("[Login] Cannot send char list: User ID is null");
            return;
        }

        // method_4(user_id)
        bb.writeMethod4(client.userId);
        
        // method_393(max_chars)
        bb.writeMethod393(maxChars);
        
        // method_393(char_count)
        bb.writeMethod393(charCount);

        for (const char of client.characters) {
            bb.writeMethod13(char.name);
            bb.writeMethod13(char.class);
            // level is commonly just "level", but python said char["level"]
            // If new char, it might be undefined, so default to 1.
            const level = char.level || 1;
            bb.writeMethod6(level, 6);
        }

        client.sendBitBuffer(0x15, bb);
    }

    static sendPopup(client: Client, message: string, disconnect: boolean): void {
        const bb = new BitBuffer();
        bb.writeMethod13(message);
        bb.writeMethod6(disconnect ? 1 : 0, 1);
        client.sendBitBuffer(0x1B, bb);
    }
}
