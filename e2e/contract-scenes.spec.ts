import { observe, record, SCENES } from './contract';
import { DEVICES, test } from './fixtures';

/**
 * Walks the app through the states apron-server-go's interop suite reaches, recording which of the contract's
 * test ids, names and selectors each shows (`contract.ts`). `contract.spec.ts` checks the records once all
 * scenes have run (it is a project that depends on this one). The short run leaves the check out, and with it the recording.
 */

for (const scene of SCENES) {
	test.describe(() => {
		test.use({ ...DEVICES[scene.device ?? 'desktop'], knobs: scene.knobs ?? {} });

		test(scene.name, async ({ preview }) => {
			if (scene.root) await preview.openRoot();
			else await preview.open();
			// The short run has no check to read the records (see playwright.config.ts): the scene's own assertions are the test.
			const recording = test.info().project.metadata.record !== false;
			await scene.steps(preview, async () => {
				if (recording) record(scene.name, await observe(preview.page));
			});
		});
	});
}
