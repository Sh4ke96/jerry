import { describe, expect, it } from 'vitest';
import { lexPhp, lexTypeScript } from '../../src/index.js';

const flat = (tokens: ReturnType<typeof lexPhp>['tokens']): string[] => tokens.map((token) => `${token.line}:${token.kind}:${token.value}`);

describe('the PHP lexer', () => {
  it('skips comments, inline HTML and heredocs, keeps strings as values and lines as written', () => {
    const { tokens, errors } = lexPhp(`<html><?php
// Route::get('/commented', X::class);
# Route::get('/hash');
/* Route::get('/block');
   still a comment */
$s = 'it\\'s /x';
$d = "path $name";
$h = <<<EOT
  Route::get('/heredoc')
  EOT;
#[Attribute]
App\\Models\\Cart::query();
?>tail <b>html</b>`);
    expect(errors).toEqual([]);
    expect(flat(tokens)).toEqual([
      '6:var:s', '6:punct:=', "6:string:it's /x", '6:punct:;',
      '7:var:d', '7:punct:=', '7:string:path $name', '7:punct:;',
      '8:var:h', '8:punct:=', '8:string:', '10:punct:;',
      '11:punct:[', '11:name:Attribute', '11:punct:]',
      '12:name:App\\Models\\Cart', '12:punct:::', '12:name:query', '12:punct:(', '12:punct:)', '12:punct:;',
    ]);
    expect(tokens[6]!.dynamic).toBe(true);
    expect(tokens[2]!.dynamic).toBeUndefined();
  });

  it('pairs brackets, recovers from stray ones, and stops at the nesting cap', () => {
    const { tokens } = lexPhp('<?php f(a[1], {b});');
    expect(tokens[1]!.pair).toBe(10);
    expect(tokens[3]!.pair).toBe(5);
    const broken = lexPhp('<?php } ( [ ) ;');
    expect(broken.errors.map((error) => error.message)).toEqual(['unmatched "}"', 'unclosed bracket before ")"']);
    const deep = lexPhp(`<?php ${'('.repeat(500)}`, 100);
    expect(deep.stopped).toBe(true);
    expect(deep.tokens.length).toBeLessThanOrEqual(101);
  });

  it('stays linear on hostile input: long unterminated strings, comments and many brackets', () => {
    const big = `<?php ${"'".repeat(1)}${'x'.repeat(2_000_000)}`;
    expect(lexPhp(big).errors[0]?.message).toBe('unterminated string');
    expect(lexPhp(`<?php /* ${'*'.repeat(1_000_000)}`).errors[0]?.message).toBe('unterminated comment');
    expect(lexPhp(`<?php ${'#\n'.repeat(200_000)}`).tokens).toEqual([]);
    expect(lexPhp(`<?php ${'() '.repeat(200_000)}`).tokens.length).toBe(400_000);
  });
});

describe('the TypeScript lexer', () => {
  it('skips comments, keeps strings, lexes template expressions and skips regular expressions', () => {
    const { tokens } = lexTypeScript(`// request({ method: 'GET', path: '/commented' })
const a = 'x // not a comment';
const t = \`/orders/\${id}/items/\${\`\${nested}\`}\`;
const r = /\\/api\\/[a-z]+\\//g.test(a) / 2;
/* a block comment
   over two lines */ const b = a;`);
    expect(flat(tokens)).toEqual([
      '2:name:const', '2:name:a', '2:punct:=', '2:string:x // not a comment', '2:punct:;',
      '3:name:const', '3:name:t', '3:punct:=', '3:template:/orders/${}/items/${}', '3:name:id', '3:template:${}', '3:name:nested', '3:punct:;',
      '4:name:const', '4:name:r', '4:punct:=', '4:punct:regex', '4:punct:.', '4:name:test', '4:punct:(', '4:name:a', '4:punct:)', '4:punct:/', '4:number:2', '4:punct:;',
      '6:name:const', '6:name:b', '6:punct:=', '6:name:a', '6:punct:;',
    ]);
    expect(tokens[8]).toMatchObject({ dynamic: true, extent: 12 });
  });

  it('ends a string at the line end, so an apostrophe in JSX text costs one line', () => {
    const { tokens } = lexTypeScript("const x = <p>Don't {go}</p>;\nimport y from 'y';");
    expect(flat(tokens).slice(-5)).toEqual(['2:name:import', '2:name:y', '2:name:from', '2:string:y', '2:punct:;']);
  });

  it('stays linear on hostile input', () => {
    expect(lexTypeScript(`\`${'${'.repeat(100_000)}`, 200).stopped).toBe(true);
    expect(lexTypeScript(`/${'a'.repeat(1_000_000)}`).tokens.length).toBeGreaterThan(0);
    expect(lexTypeScript(`'${'x'.repeat(2_000_000)}`).errors[0]?.message).toBe('unterminated string');
  });
});
