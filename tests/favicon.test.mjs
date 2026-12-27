import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

test('the community favicon is a real multi-resolution ICO with compatible PNG frames',async()=>{
  const b=await readFile(new URL('../apps/web/public/favicon.ico',import.meta.url));
  assert.equal(b.readUInt16LE(0),0);
  assert.equal(b.readUInt16LE(2),1);
  assert.equal(b.readUInt16LE(4),3);
  for(let i=0;i<3;i++){
    const off=6+i*16,n=[16,32,48][i],size=b.readUInt32LE(off+8),payload=b.readUInt32LE(off+12);
    assert.equal(b[off],n);assert.equal(b[off+1],n);
    assert.ok(payload+size<=b.length);
    assert.equal(b.subarray(payload,payload+8).toString('hex'),'89504e470d0a1a0a');
    assert.equal(b.readUInt32BE(payload+16),n);assert.equal(b.readUInt32BE(payload+20),n);
  }
  const touch=await readFile(new URL('../apps/web/public/brand/community-touch.png',import.meta.url));
  assert.equal(touch.readUInt32BE(16),180);assert.equal(touch.readUInt32BE(20),180);
});
