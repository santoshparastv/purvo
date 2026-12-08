import test from 'node:test';
import assert from 'node:assert/strict';
import {publicName} from '../src/public-name.js';
test('public identity uses Telegram display name only, not handles or private details',()=>{
 assert.equal(publicName({username:'chosen_name',telegramUsername:'tg_handle',telegramName:'Anika Shah'}),'Anika Shah');
 assert.equal(publicName({username:'user_1234567890abcdef',telegramName:'Anika'}),'Anika');
 assert.equal(publicName({username:'custom',fullName:'Private Name',email:'private@example.com'}),'Member');
});
