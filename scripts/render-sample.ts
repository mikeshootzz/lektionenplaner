// Renders the sample plan to out/sample.pdf for visual checks of the template geometry.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { samplePlan } from '../src/pdf/fixtures/sample-plan'
import { renderPlanPdf } from '../src/pdf/render'

const bytes = await renderPlanPdf(samplePlan(), new Uint8Array(readFileSync('public/vorlage.pdf')))
mkdirSync('out', { recursive: true })
writeFileSync('out/sample.pdf', bytes)
console.log('wrote out/sample.pdf')
