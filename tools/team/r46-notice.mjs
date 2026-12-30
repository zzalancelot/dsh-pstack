// Never forward stack strings, exception messages, assertions' values or absolute paths.
export function diagnostic(v){
 const s=String(v.output??'')
 const error=s.match(/\b(AssertionError|SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|ERR_ASSERTION)\b/)?.[1]
 const at=s.match(/(?:^|[\s/(])([\w-]{1,64}(?:\.test)?\.[cm]?js):(\d{1,6})(?::(\d{1,6}))?/)
 const counts={}
 for(const [,kind,n] of s.matchAll(/(?:^|\n)[#ℹ ]*(tests|pass|fail|skipped) (\d{1,7})\b/g))counts[kind]=Number(n)
 const operator=s.match(/operator:\s*['"]?(strictEqual|deepStrictEqual|equal|match)\b/)?.[1]
 return {id:v.id,suite:'node',terminal:v.terminal===true,passed:v.passed===true,exitCode:v.exitCode,
   output:JSON.stringify({error,operator,counts,location:at&&{basename:at[1],line:+at[2],column:+at[3]||undefined}})}
}
