import { generate, type FreeConfig } from '../../scenarios/generator.ts'

addEventListener('message', (e: MessageEvent<FreeConfig>) => postMessage(generate(e.data)))
