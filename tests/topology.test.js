/*
 * Character topology pipeline (v2 schema) verification:
 * - v1 flat payloads gain v2 defaults (migration is additive, nothing breaks)
 * - v2 nested specs flatten onto the same flat keys the studio renders from
 * - invalid enums/clamps are rejected or clamped at the cleansing boundary
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanDesignParams, DESIGN_DEFAULTS, defaultDesignFor } from '../server/studio3d.js';

test('topology: v1 design payload gains v2 defaults', () => {
  const v1 = { height: 1.82, build: 4, hairStyle: 'layered', outfitTop: 'sleeveless', pose: 'relaxed' };
  const cleaned = cleanDesignParams(v1);
  // v1 fields survive untouched
  assert.equal(cleaned.height, 1.82);
  assert.equal(cleaned.build, 4);
  assert.equal(cleaned.hairStyle, 'layered');
  // defaults (as applied on first save via defaultDesignFor) carry the v2 fields
  const merged = { ...defaultDesignFor({ profile: {} }), ...cleaned };
  assert.equal(merged.construction, 'sphere');
  assert.equal(merged.figureStyle, 'realistic'); // new designs default to the realistic builder
  assert.equal(merged.mouthTopology, 'a');
  assert.equal(merged.noseTopology, 'a');
  assert.equal(merged.buildType, 'neutral');
  assert.equal(merged.hipScale, 1);
  assert.equal(merged.age, 0);
  assert.equal(merged.styleShader, 'flat');
  assert.equal(merged.styleOutline, false);
  assert.equal(merged.subdivisionLevel, 0);
  assert.equal(DESIGN_DEFAULTS.construction, 'sphere');
});

test('topology: v2 nested spec flattens onto flat design keys', () => {
  const spec = {
    version: 2,
    meta: { name: 'Test', age: 17, heightCm: 168, build: 'athletic' },
    head: { construction: 'box', mouthTopology: 'd', noseTopology: 'c', morphs: { jawWidth: 0.9, eyeScale: 1.2 } },
    body: { morphs: { hipScale: 1.1, breadth: 1.05 }, subdivisionLevel: 2 },
    outfit: [
      { slot: 'top', assetId: 'shirt', colorHex: '#20222a' },
      { slot: 'bottom', assetId: 'cargo', colorHex: '#2c2f36' },
      { slot: 'footwear', assetId: 'platform', colorHex: '#101114' },
    ],
    hair: { assetId: 'layered', colorHex: '#14100e' },
    eyes: { colorHex: '#35b06a', morphs: { eyeSpacing: 0.95 } },
    style: { shader: 'toon', outline: true },
  };
  const cleaned = cleanDesignParams(spec);
  assert.equal(cleaned.construction, 'box');
  assert.equal(cleaned.mouthTopology, 'd');
  assert.equal(cleaned.noseTopology, 'c');
  assert.equal(cleaned.buildType, 'athletic');
  assert.equal(cleaned.age, 17);
  assert.equal(cleaned.height, 1.68);
  assert.equal(cleaned.hipScale, 1.1);
  assert.equal(cleaned.breadth, 1.05);
  assert.equal(cleaned.jawWidth, 0.9);
  assert.equal(cleaned.eyeScale, 1.2);
  assert.equal(cleaned.eyeSpacing, 0.95);
  assert.equal(cleaned.subdivisionLevel, 2);
  assert.equal(cleaned.outfitTop, 'shirt');
  assert.equal(cleaned.outfitColor, '#20222a');
  assert.equal(cleaned.outfitBottom, 'cargo');
  assert.equal(cleaned.bottomColor, '#2c2f36');
  assert.equal(cleaned.shoeStyle, 'platform');
  assert.equal(cleaned.shoeColor, '#101114');
  assert.equal(cleaned.hairStyle, 'layered');
  assert.equal(cleaned.hairColor, '#14100e');
  assert.equal(cleaned.eyeColor, '#35b06a');
  assert.equal(cleaned.styleShader, 'toon');
  assert.equal(cleaned.styleOutline, true);
});

test('topology: box-subdivision alias maps to box; flat keys win over nested', () => {
  const cleaned = cleanDesignParams({
    head: { construction: 'box-subdivision', mouthTopology: 'b' },
    construction: 'sphere', mouthTopology: 'a', height: 1.9,
    meta: { heightCm: 150 },
  });
  assert.equal(cleaned.construction, 'sphere'); // flat wins
  assert.equal(cleaned.mouthTopology, 'a');
  assert.equal(cleaned.height, 1.9);
  const aliasOnly = cleanDesignParams({ head: { construction: 'box-subdivision' } });
  assert.equal(aliasOnly.construction, 'box');
});

test('topology: invalid enums are dropped, numeric fields clamped', () => {
  const cleaned = cleanDesignParams({
    construction: 'icosphere', mouthTopology: 'z', noseTopology: '', buildType: 'huge',
    hipScale: 9, age: 400, styleShader: 'phong', subdivisionLevel: 99,
  });
  assert.equal(cleaned.construction, undefined);
  assert.equal(cleanDesignParams({ figureStyle: 'voxel' }).figureStyle, undefined);
  assert.equal(cleanDesignParams({ figureStyle: 'blocky' }).figureStyle, 'blocky');
  assert.equal(cleaned.mouthTopology, undefined);
  assert.equal(cleaned.noseTopology, undefined);
  assert.equal(cleaned.buildType, undefined);
  assert.equal(cleaned.hipScale, 1.35);
  assert.equal(cleaned.age, 120);
  assert.equal(cleaned.styleShader, undefined);
  assert.equal(cleaned.subdivisionLevel, 3);
});

test('female creator redesign: feminine build, anime eyes, blush survive cleansing', () => {
  const cleaned = cleanDesignParams({
    buildType: 'feminine', eyeShape: 'anime', blush: 0.65, hairStyle: 'hime',
  });
  assert.equal(cleaned.buildType, 'feminine');
  assert.equal(cleaned.eyeShape, 'anime');
  assert.equal(cleaned.blush, 0.65);
  assert.equal(cleaned.hairStyle, 'hime');
  // blush clamps to [0,1]; unknown eye shapes / builds still drop
  assert.equal(cleanDesignParams({ blush: 7 }).blush, 1);
  assert.equal(cleanDesignParams({ blush: -2 }).blush, 0);
  assert.equal(cleanDesignParams({ eyeShape: 'sparkly' }).eyeShape, undefined);
  assert.equal(cleanDesignParams({ buildType: 'curvy' }).buildType, 'curvy');
  // nested v2 spec: feminine build + blush morph flatten too
  const spec = cleanDesignParams({
    version: 2, meta: { build: 'feminine' }, head: { morphs: { blush: 0.4 } },
    eyes: { morphs: { eyeShape: 'anime' } }, hair: { assetId: 'bob' },
  });
  assert.equal(spec.buildType, 'feminine');
  assert.equal(spec.blush, 0.4);
  assert.equal(spec.eyeShape, 'anime');
  assert.equal(spec.hairStyle, 'bob');
});
