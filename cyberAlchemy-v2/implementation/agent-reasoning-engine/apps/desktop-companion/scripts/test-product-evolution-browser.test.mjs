import test from 'node:test';
import {runProductEvolutionBrowser} from './test-product-evolution-browser.mjs';

test('owning product and Evolution readers retain independent diagnostics and read-only journeys',
  {timeout: 180000, skip: process.env.ARE_PRODUCT_EVOLUTION_BROWSER_JOIN !== '1'}, async t => {
    t.diagnostic(JSON.stringify(await runProductEvolutionBrowser()));
  });
