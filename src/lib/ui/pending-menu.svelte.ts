import type { PendingMenuSection } from '$lib/design/components/types';
import { AnchoredPopover, type PopoverRequest } from './popover.svelte';
import type { PendingCommand } from './pending';

/**
 * The menu of a pending mark, for whichever was pressed last: `PendingMenu` (mounted once, outside the timeline, on
 * demand) draws the open request.
 */
export interface PendingMenuRequest extends PopoverRequest {
	/** The action whose mark was pressed. */
	id: string;
	/**
	 * Its section (`all` false: beside the mark), or one for each of its row's pending actions (`all`: a bottom sheet),
	 * as they are at `now`: read as the menu draws, so it follows them, and closes once there are none.
	 */
	sections(now: number, all: boolean): readonly PendingMenuSection[];
	choose(id: string, command: PendingCommand): void;
}

export const pendingMenu = new AnchoredPopover<PendingMenuRequest>();
