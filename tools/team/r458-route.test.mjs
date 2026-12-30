import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchesRoute,endpoint,run} from './r458.mjs'

test('historical 1017 transport is fixed to the exact provider and credential ref',async()=>{
 const s='      deeptime:\n        apiKeyEnv: DEEPSEEK_API_KEY\n        api: openai-completions\n        baseURL: https://tokenapi.deeptimetoken.com/v1\n        models:\n        - id: deepseek-v4.1-flash-1017'
 assert.ok(matchesRoute(s))
 assert.equal(endpoint,'https://tokenapi.deeptimetoken.com/v1/chat/completions')
 for(const input of [s+'\n'+s,s.replace('https:', 'http:'),s.replace('com/v1','com.invalid/v1'),s.replace('1017','other'),s.replace('DEEPSEEK','OTHER'),s+'\n        apiKeyEnv: OTHER',s.replace('deeptime:', 'alternate:')])assert.ok(!matchesRoute(input))
 await assert.rejects(run({grant:'/nonexistent/unsigned'}))
})
