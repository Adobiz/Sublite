import { describe, expect, it } from 'vitest';
import { extractWbiKeyFromUrl, getMixinKey, md5, signWbiParams } from '../src/shared/wbi';

describe('wbi signing & md5', () => {
  it('computes standard RFC 1321 MD5 digests', () => {
    expect(md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5('message digest')).toBe('f96b697d7cb7938d525a2f31aaf161d0');
  });

  it('extracts wbi keys from Bilibili nav image URLs', () => {
    expect(
      extractWbiKeyFromUrl('https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png'),
    ).toBe('7cd084941338484aae1ad9425b84077c');
  });

  it('derives deterministic mixinKey and signs params with w_rid', () => {
    const imgKey = '7cd084941338484aae1ad9425b84077c';
    const subKey = '4932caff0ff746eab6f01bf08b70ac45';
    const mixinKey = getMixinKey(imgKey, subKey);
    expect(mixinKey).toBe('ea1db124af3c7062474693fa704f4ff8');

    const signed = signWbiParams({ foo: '114', bar: '514', zab: 1919810 }, imgKey, subKey, 1702204169);
    expect(signed).toContain('bar=514&foo=114&wts=1702204169&zab=1919810&w_rid=');
    expect(signed).toMatch(/w_rid=[0-9a-f]{32}$/);
  });
});
