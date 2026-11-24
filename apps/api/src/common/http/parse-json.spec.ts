import { parseJsonWithBigInt } from './parse-json.js';

describe('lossless JSON decoding', () => {
  it('preserves nested large positive and negative integer literals', () => {
    expect(parseJsonWithBigInt('{"id":9007199254740993,"nested":[-9007199254740993,42]}')).toEqual({
      id: 9007199254740993n,
      nested: [-9007199254740993n, 42],
    });
  });
  it('preserves strings, booleans, null and ordinary numeric values', () => {
    expect(parseJsonWithBigInt('["9007199254740993",true,null,1.5,2e3]')).toEqual([
      '9007199254740993',
      true,
      null,
      1.5,
      2000,
    ]);
  });
  it('rejects malformed JSON', () => {
    expect(() => parseJsonWithBigInt('{"secret":')).toThrow(SyntaxError);
  });
});
