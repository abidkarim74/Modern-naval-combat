import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';

// Babylon NullEngine rendering API mock for canvas texture
globalThis.OffscreenCanvas ??= class {
  constructor(width, height) { this.width = width; this.height = height; }
  getContext() {
    return {
      getImageData: (_x, _y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
      putImageData() {},
    };
  }
};

async function sourceModuleUrl(url) {
  const source = await readFile(url, 'utf8');
  let transpiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  const imports = [...transpiled.matchAll(/from\s+(["'])([^"']+)\1/g)];
  for (const [statement, , specifier] of imports) {
    const name = specifier.startsWith('@babylonjs/core/') && !specifier.endsWith('.js') ? `${specifier}.js` : specifier;
    const resolved = name.startsWith('.') ? await sourceModuleUrl(new URL(`${name}.ts`, url)) : import.meta.resolve(name);
    transpiled = transpiled.replace(statement, `from ${JSON.stringify(resolved)}`);
  }
  return `data:text/javascript;base64,${Buffer.from(transpiled).toString('base64')}`;
}

const { MissileImpactEffects, classifyMissileImpact } = await import(await sourceModuleUrl(new URL('../src/world/MissileImpactEffects.ts', import.meta.url)));

test('classifyMissileImpact correctly identifies water, empty land, buildings, and radar', () => {
  // 1. Water impacts (open sea and offshore coordinates)
  const openSea = classifyMissileImpact(new Vector3(0, 0, 0));
  assert.equal(openSea.medium, 'water');
  assert.equal(openSea.groundY, 0);

  const offshoreNorth = classifyMissileImpact(new Vector3(660, 0, 3000));
  assert.equal(offshoreNorth.medium, 'water');

  // 2. Empty land impacts (island slopes and hills clear of facilities)
  const ridgeSlope = classifyMissileImpact(new Vector3(750, 40, 2100));
  assert.equal(ridgeSlope.medium, 'land');
  assert.ok(ridgeSlope.groundY > 0.8, 'land elevation must be above sea level');

  const westCliff = classifyMissileImpact(new Vector3(500, 25, 2050));
  assert.equal(westCliff.medium, 'land');

  // 3. Building impacts
  const commandHq = classifyMissileImpact(new Vector3(361, 10, 2118));
  assert.equal(commandHq.medium, 'building');
  assert.equal(commandHq.targetId, 'base');

  const barracks = classifyMissileImpact(new Vector3(414, 10, 2117));
  assert.equal(barracks.medium, 'building');
  assert.equal(barracks.targetId, 'barracks');

  const harborDock = classifyMissileImpact(new Vector3(360, 2, 1860));
  assert.equal(harborDock.medium, 'building');
  assert.equal(harborDock.targetId, 'harbor');

  const ridgePost = classifyMissileImpact(new Vector3(910, 30, 2178));
  assert.equal(ridgePost.medium, 'building');
  assert.equal(ridgePost.targetId, 'ridge');

  // 4. Radar & Military vehicle impacts
  const coastalRadar = classifyMissileImpact(new Vector3(298, 12, 2074));
  assert.equal(coastalRadar.medium, 'radar');
  assert.equal(coastalRadar.targetId, 'radar');

  const beregNorth = classifyMissileImpact(new Vector3(340, 10, 2190));
  assert.equal(beregNorth.medium, 'radar');
  assert.equal(beregNorth.targetId, 'bereg-n');

  const beregSouth = classifyMissileImpact(new Vector3(416, 10, 1984));
  assert.equal(beregSouth.medium, 'radar');
  assert.equal(beregSouth.targetId, 'bereg-s');
});

test('MissileImpactEffects spawns distinct visual and physics elements for each surface', async t => {
  const engine = new NullEngine({ renderWidth: 32, renderHeight: 32 });
  const scene = new Scene(engine);
  const effects = new MissileImpactEffects(scene);

  t.after(() => {
    effects.dispose();
    scene.dispose();
    engine.dispose();
  });

  // Test Water Impact
  const waterImpact = effects.triggerImpact(new Vector3(100, 0, 500));
  assert.equal(waterImpact.medium, 'water');
  assert.ok(scene.particleSystems.some(p => p.name === 'water-geyser-droplets'));
  assert.ok(scene.particleSystems.some(p => p.name === 'water-base-surge'));
  assert.ok(scene.meshes.some(m => m.name === 'missile-water-geyser-spire'));
  assert.ok(scene.meshes.some(m => m.name === 'missile-water-foam-ring'));

  // Test Land Impact
  const landImpact = effects.triggerImpact(new Vector3(750, 35, 2100));
  assert.equal(landImpact.medium, 'land');
  assert.ok(scene.particleSystems.some(p => p.name === 'land-dust-mushroom'));
  assert.ok(scene.particleSystems.some(p => p.name === 'land-smolder-embers'));
  assert.ok(scene.meshes.some(m => m.name.startsWith('ejecta-rock-')));
  assert.ok(scene.meshes.some(m => m.name.startsWith('missile-impact-crater-')));

  // Test Building Impact
  const buildingImpact = effects.triggerImpact(new Vector3(361, 10, 2118));
  assert.equal(buildingImpact.medium, 'building');
  assert.ok(scene.particleSystems.some(p => p.name === 'building-concrete-powder'));
  assert.ok(scene.particleSystems.some(p => p.name === 'building-persistent-smoke'));
  assert.ok(scene.meshes.some(m => m.name.startsWith('building-rubble-')));

  // Test Radar Impact
  const radarImpact = effects.triggerImpact(new Vector3(298, 12, 2074));
  assert.equal(radarImpact.medium, 'radar');
  assert.ok(scene.particleSystems.some(p => p.name === 'radar-metal-sparks'));
  assert.ok(scene.particleSystems.some(p => p.name === 'radar-diesel-fire-smoke'));
  assert.ok(scene.meshes.some(m => m.name.startsWith('shrapnel-plate-')));
  assert.ok(effects.destroyedTargetIds.has('radar'));

  // Advance time and check animation step
  effects.update(0.1);
  effects.update(0.5);

  // Disposal cleanly releases all resources
  effects.dispose();
  assert.equal(effects.destroyedTargetIds.size, 0);
});
