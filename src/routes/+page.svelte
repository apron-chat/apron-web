<script lang="ts">
	import { commandReference, docViewerHost, editorsNudge, fileUpload, avatarUpload, queuedFiles, installNudge, descriptionSheet, mentionAddLine, messageEditor, newPrivateDialog, newThreadDialog, pendingMenuHost, profileCardHost, reactorsPopover, roomPickerDialog, roomPicks, searchDialog, selectionBar, serverPaneHost, jobBarHost, shortcutsDialog, signInLinkDialog } from '$lib/components/lazy';
	import { onMount, tick, untrack } from 'svelte';
	import { fromAction, type Attachment as SvelteAttachment } from 'svelte/attachments';
	import { pushState, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { passkeySupportError } from '$lib/protocol/webauthn';
	import { ChatClient, ConnectionLost, UNSUPPORTED, type OperationHandle, defaultWebSocketUrl, editableTitle, findMessage, keepsBio, normalizeWebSocketUrl, serverArchive, serverLook, serverMedia, serverSettings, timelineMessages, webPushKey, yourPermissions, type ClientSnapshot, type EmbedEdits, type MediaTypes, type Notice, type RoomSnapshot, type SendOptions, type UploadState, type WebSocketFactory } from '$lib/protocol/client';
	import { embedsLabel, serverOrigin } from '$lib/protocol/embeds';
	import { withoutBidiOverrides } from '$lib/protocol/plain-text';
	import { compareLogIds } from '$lib/protocol/reducer';
	import { destinationUrl, elsewhereUrl, readDestination, serverTabUrl, type Destination } from '$lib/ui/address';
	import { readApronLink, writeApronLink, type ApronLink } from '$lib/ui/apron-link';
	import type { Embed, MessageRecord } from '$lib/protocol/types';
	import { isJsonObject, isSystemId, type Identity } from '$lib/protocol/types';
	import { hasTaskItems, markdownRoles } from '$lib/protocol/markdown';
	import Composer from '$lib/components/Composer.svelte';
	import ReadOnlyBar from '$lib/components/ReadOnlyBar.svelte';
	import ConnectScreen from '$lib/components/ConnectScreen.svelte';
	import { SettleFlag } from '$lib/ui/settle-flag';
	import { onMac } from '$lib/ui/handheld';
	import { signedInScheme, signInScheme, type Scheme } from '$lib/ui/sign-in';
	import JumpBar from '$lib/components/JumpBar.svelte';
	import TimelineMessage from '$lib/components/TimelineMessage.svelte';
	import EmbedItem from '$lib/components/embeds/Embed.svelte';
	import type { Face, MediaSrc, MessageEmbed, MessageHandlers, MessageTestids } from '$lib/design/components/types';
	import { linkedRoomIn, messageView, sourceEmbed, type LinkedRoom, type MessageCaps, type MessageContext, type MessageRow, type MessageView } from '$lib/ui/message-view';
	import { decorateCode } from '$lib/ui/copy-code';
	import { emojiAnchor, emojiPicker, type EmojiPickerRequest } from '$lib/ui/emoji-picker.svelte';
	import { openProfileFrom, profileCard } from '$lib/ui/profile-card.svelte';
	import { docViewer } from '$lib/ui/doc-viewer.svelte';
	import { reactorsList, showReactors } from '$lib/ui/reactors.svelte';
	import { serverPane } from '$lib/ui/server-pane.svelte';
	import RoomHeader from '$lib/components/RoomHeader.svelte';
	import Sidebar from '$lib/components/Sidebar.svelte';
	import SidebarHandle from '$lib/components/SidebarHandle.svelte';
	import MemberListSidebar from '$lib/components/MemberListSidebar.svelte';
	import NotifyPrompt from '$lib/components/NotifyPrompt.svelte';
	import { markFirstMessages } from '$lib/startup-marks';
	import { INSTALL_OFFER_AFTER_MS, installWay, installedAlready } from '$lib/ui/install';
	import StatusBanner from '$lib/design/components/StatusBanner.svelte';
	import IconButton from '$lib/design/components/IconButton.svelte';
	import ConnectionNotice from '$lib/components/ConnectionNotice.svelte';
	import OfflineBanner from '$lib/components/OfflineBanner.svelte';
	import { watchNetwork } from '$lib/ui/network';
	import { appIcon } from '$lib/ui/app-icon.svelte';
	import { Outbox } from '$lib/ui/outbox.svelte';
	import { lostWithConnection } from '$lib/ui/outcome';
	import { makeRequestId, RequestTimeout, withOwnReactions } from '$lib/protocol/client-internals';
	import { PendingIndex, type IndexedItem } from '$lib/ui/pending-index.svelte';
	import { inFlight, midAttempt, pendingLabel, pendingMenu as menuOf, tailClaims, type PendingCommand } from '$lib/ui/pending';
	import { pendingMenu } from '$lib/ui/pending-menu.svelte';
	import type { PendingMark } from '$lib/design/components/types';
	import Check from '@lucide/svelte/icons/check';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import NoRoom from '$lib/components/NoRoom.svelte';
	import Toasts from '$lib/components/Toasts.svelte';
	import ThreadCard from '$lib/components/ThreadCard.svelte';
	import ThreadDescription from '$lib/components/ThreadDescription.svelte';
	import TimelineDivider from '$lib/design/components/TimelineDivider.svelte';
	import TypingIndicator from '$lib/design/components/TypingIndicator.svelte';
	import NoticeLine from '$lib/components/NoticeLine.svelte';
	import MembershipLine from '$lib/components/MembershipLine.svelte';
	import PrivateIntro from '$lib/design/components/PrivateIntro.svelte';
	import AddedBanner from '$lib/design/components/AddedBanner.svelte';
	import { ArrivalWatch, addRoomMembers, aloneIn, othersIn } from '$lib/ui/private-rooms';
	import { absentInMessages, absentMentions, absentMentionsCss, addMembers, knownMemberIds, noteAbsentMention, couldNotAdd, isGuest, unheldRoleHolders, outsidersOf } from '$lib/ui/members';
	import { faceOf, roomFaces } from '$lib/ui/faces';
	import { receiptsByMessage, steadyReceipts } from '$lib/ui/receipts';
	import { attachmentLimits, composerAction, isAvatarCommand, isDebugRevealToken, revealTokenNotice } from '$lib/ui/commands';
	import { Commands } from '$lib/ui/command-offer.svelte';
	import { DEFAULT_ROOM_ID } from '$lib/protocol/client-types';
	import { pillKey, serverLabel } from '$lib/ui/connection';
	import { directory, type TextOrigin } from '$lib/ui/directory.svelte';
	import { FeedbackState, refusedAs, type Feedback } from '$lib/ui/feedback.svelte';
	import type { LiveComposer } from '$lib/ui/live-composer.svelte';
	import type { Attachment } from '$lib/ui/images';
	import { MentionTracker } from '$lib/ui/mentions.svelte';
	import { IncomingMessageTracker } from '$lib/ui/incoming-messages';
	import { UnreadTracker, countElsewhere, mutedMentions } from '$lib/ui/unread.svelte';
	import { ReadPositions } from '$lib/ui/read-positions';
	import { RoomOrder } from '$lib/ui/room-order.svelte';
	import { mayEditText, SHARED_TEXT } from '$lib/protocol/editors';
	import { sentBefore, yourSent } from '$lib/ui/recall-sent';
	import { embedsOf, hueOf, isOwn, mayMove, mentionsMe, mentionsOf, peopleIn, messageSnippet, plainTextOf, senderName, textOf } from '$lib/ui/messages';
	import { removeEmbedQuestion } from '$lib/ui/attachments';
	import { messageLog, messageLogHtml } from '$lib/ui/message-log';
	import { quickReactions, reactedWith, reactionChips, rememberReaction, toggledReaction, withSuggestions, type ReactionChip } from '$lib/ui/reactions';
	import { suggestedReactions } from '$lib/protocol/suggest-reactions';
	import { canTakeBack, queuedEdit, queuedReactions, reactionDelta, reappliedReactions } from '$lib/ui/send-queue';
	import { MessageSelection, type MoveAuthors } from '$lib/ui/selection.svelte';
	import { CONNECTION_LINE_AFTER_MS, SessionView } from '$lib/ui/session.svelte';
	import { MEMBER_LIST_WIDTHS, ROOMS_LIST_WIDTHS, SidebarLayout } from '$lib/ui/sidebar.svelte';
	import { NARROW_MAX, WIDE_MIN } from '$lib/ui/breakpoints';
	import { closedTerminals } from '$lib/ui/terminal-closed.svelte';
	import { loadDisplayName, loadMemberListPrefs, loadNotificationsEnabled, notificationsChosen, installOfferAnswered, answerInstallOffer, loadRecentReactions, saveRecentReactions, loadRecentServers, loadServerUrl, loadSidebarPrefs, refreshRecentServer, rememberServer, saveDisplayName, saveLastSignIn, saveMemberListPrefs, saveServerUrl, saveNotificationsEnabled, saveSidebarPrefs, loadNotifyScopes, saveNotifyScopes, NOTIFY_SCOPES_KEY, HIDDEN_DESCRIPTIONS_KEY, INSTALL_OFFER_KEY, loadAddedRooms, saveAddedRooms, saveLastAccount, loadHiddenDescriptions, hideDescription, showDescription, descriptionHidden, descriptionUpdated, type QueuedAbout, type QueuedAction, type QueuedDelete, type QueuedEdit, type QueuedFile, type QueuedMessage, type QueuedReactions, type RecentServer, keptQueuedFileKeys, queuedFilesKept, queuedFilesOf } from '$lib/ui/storage';
	import TimelineLoading from '$lib/design/components/TimelineLoading.svelte';
	import RateLimitNotice from '$lib/design/components/RateLimitNotice.svelte';
	import SystemLine from '$lib/design/components/SystemLine.svelte';
	import AppShell from '$lib/design/components/AppShell.svelte';
	import DropZone from '$lib/design/components/DropZone.svelte';
	import EmptyState from '$lib/design/components/EmptyState.svelte';
	import Button from '$lib/design/components/Button.svelte';
	import { ServerClaim, serverHeldElsewhere } from '$lib/ui/server-claim';
	import FloatingDayPill from '$lib/design/components/FloatingDay.svelte';
	import PanelToggle from '$lib/design/components/PanelToggle.svelte';
	import { ViewKeeper } from '$lib/ui/view-keeper';
	import type { HistoryKeeper } from '$lib/history/history-keeper';
	import type * as RoomPicks from '$lib/ui/room-picks';
	import { takeKeeper } from '$lib/history/startup';
	import { takeEarlyConnection } from '$lib/protocol/early-connection';
	import { startServer } from '$lib/ui/start-server';
	import { PREVIEW_SERVER } from '$lib/preview/preview-server';
	import { historySettings } from '$lib/history/settings.svelte';
	import { mediaAskClick } from '$lib/ui/media-ask';
	import { mediaSettings } from '$lib/ui/media-settings.svelte';
	import { animationSettings } from '$lib/ui/animation-settings.svelte';
	import { receiptSettings } from '$lib/ui/receipt-settings.svelte';
	import { onlyPreferencesDiffer, preferencesOpener } from '$lib/ui/preferences.svelte';
	import { nextRoomRow } from '$lib/ui/room-steps';
	import { articleOf, isMessageRow, isTimelineItem, MESSAGE_STEPS, messageRows, rowControls, stepMessage, tabbableOutside, timelineItems } from '$lib/ui/message-focus';
	import { searchKey } from '$lib/ui/search-keys';
	import { buildRoomTimeline, collapseGap, historyHead, markServerEnd, steady, threadEntries, threadStartedFrom, threadDescriptionFor, threadTitleFor, type ThreadEntry, type TimelineItem } from '$lib/ui/timeline';
	import { takeSignInLink } from '$lib/ui/sign-in-link';
	import { returnedWaiting } from '$lib/ui/sign-in-window';
	import { SignInLinks } from '$lib/ui/link-controller.svelte';
	import { findProposal } from '$lib/protocol/proposals';
	import { dayKeyOf, dayLabelOf, idMillis, isGrouped } from '$lib/ui/time';
	import { showTitleAgain, tabRoom, tabTitle } from '$lib/ui/attention';
	import { trackKeyboard } from '$lib/ui/viewport';
	import { linkPreviews, PREVIEW_WAIT_MS } from '$lib/ui/link-previews';
	import { carriesFiles, fileDrop, pastedFiles } from '$lib/ui/file-transfer';
	import { PaneDrafts, editChanged, pageDrafts, type StagedFile } from '$lib/ui/pane-drafts.svelte';
	import { DraftKeeper, draftServer, isPaneDraftKey } from '$lib/ui/draft-keeper.svelte';
	import { RoomEdit, type EditedRoom } from '$lib/ui/room-edit.svelte';
	import { backCloses } from '$lib/ui/viewer.svelte';
	import { loadKeptSessionUser } from '$lib/protocol/client-internals';
	import { PagePresence } from '$lib/ui/presence.svelte';
	import { JUMP_WAIT_MS, TimelineViewport, until } from '$lib/ui/timeline-viewport.svelte';
	import { Backfill, reachesBefore, type BackfillAsk, type BackfillEnd } from '$lib/ui/backfill.svelte';
	import { HistoryGaps } from '$lib/ui/history-gap.svelte';
	import { Quotes } from '$lib/ui/quotes.svelte';
	import { setAppBadge, closeReadNotifications, messageNotificationTag, notificationBody, notificationClickTarget, notificationGroup, notificationTitle, notificationPermission, pushClickTarget, PUSH_ID_PARAM, PUSH_ID_QUERY, PUSH_MESSAGE_PARAM, PUSH_ROOM_PARAM, pushRoute, offersAtSignIn, offersNotifications, requestNotificationPermission, showNotification, type PushTarget, type NotificationPermissionState, type NotificationTarget, type NotificationTestResult } from '$lib/ui/notifications';
	import { playPing } from '$lib/ui/attention';
	import { isPaused, muteFor, type PausedUntil } from '$lib/ui/pause';
	import { pageSilenced } from '$lib/ui/user-status';
	import { PushSettings } from '$lib/ui/push-settings.svelte';
	import type { PushTitles } from '$lib/ui/push-titles';
	import { notifyAccount, notifyScopesOf, pushTriggers } from '$lib/ui/notify-scopes';
	import { arrivalAlerts, type Alerts } from '$lib/ui/alerts';
	import { readAction, readElsewhere, readFurthest } from '$lib/ui/read-action';
	import { createdRoom, createdThread, moveCheck, type PendingJoin, type PendingThread } from '$lib/ui/created';
	import { canMoveThread } from '$lib/ui/move-targets';
	import { messageOf, Task } from '$lib/ui/task.svelte';
	import { accountServer, canOfferInstall, isStandalone, keepsPushOff, needsHomeScreen, offeredTriggers, webPushAccount, webPushPreference, webPushSupported, type InstallPromptEvent } from '$lib/ui/web-push';

	/**
	 * A thread being started, named in the NewThreadDialog: under `room`, with
	 * what its form starts with. From the room's +, nothing else; from a
	 * message, `message`, which its first reply then answers; from select
	 * mode, `moving`, the selected messages that move into it.
	 */
	type NewThread = {
		room: { id: string; title: string; private?: true };
		title: string;
		description: string;
		message?: string;
		/** Who wrote `message`, whom a first message written in the dialog replies to. */
		replyTo?: string;
		moving?: number;
	};

	/**
	 * How long a members listing stays current when the mention picker opens, in a pane read without joining it: a
	 * joined room's members came with its listing and stay current by memberships (§4.2.2), so it lists nothing.
	 */
	const MEMBERS_FRESH_MS = 15_000;
	/** Before the server's words when it refuses a message or an edit sent at once, so they don't read as this app's own. */
	const MESSAGE_REFUSED = 'Message refused';
	const EDIT_REFUSED = 'Edit refused';
	/** How long the open room's messages wait for its thread listing, so the cards arrive with them. */
	const THREADS_WAIT_MS = 3000;
	/** How long "Back online" stays once the way back is over. */
	const BACK_ONLINE_MS = 3000;
	/** The shortest gap between listings made because the pane has no members. */
	const MEMBERS_RETRY_MS = 10_000;
	/**
	 * A window shorter than this has no room for the header, a room's description at its five and a half lines, a draft
	 * at the composer's 200px and three lines of the timeline (about 44 + 150 + 270 + 96): the description makes way for
	 * the draft. An iPhone SE's with its keyboard up is 330px, a large phone's 590px or so, and a tablet's more.
	 */
	const SHORT_PANE_PX = 560;

	const session = new SessionView();
	const feedback = new FeedbackState();
	/** The connection error closed from its toast; one that clears and comes back shows again. */
	let dismissedError = $state<string | undefined>();
	const mentions = new MentionTracker();
	/** How many mentions of you have arrived, muted rooms included: each new one can alert the tab. */
	let audibleMentions = $state(0);
	const incomingMessages = new IncomingMessageTracker();
	const unread = new UnreadTracker();
	/** How far you have read each room and thread, kept for the account (or this server's guests) on this device. */
	const readPositions = new ReadPositions(() => notifyKey);
	const presence = new PagePresence();
	/** Each pane's unsent draft, kept on this device so a reload doesn't lose it, unless local history is turned off. */
	const draftKeeper = new DraftKeeper(() => historySettings.retention !== 'off', draftOwner);
	const drafts = new PaneDrafts(draftKeeper);
	/**
	 * Sends what was queued while not connected, once connected, in order (`Outbox`): only on a connection with its
	 * rooms listed, so a room not listed yet isn't taken to be gone.
	 */
	const outbox = new Outbox({
		queuedKeys: () => drafts.queuedKeys,
		queuedIn: (key) => drafts.queuedIn(key),
		replaceQueued: (key, action, id) => drafts.replaceQueued(key, action, id),
		unqueue: (key, id) => drafts.unqueue(key, id),
		ready: () => Boolean(client) && session.ready && session.roomsListed && !session.readOnly,
		placeOf: (key, action) => {
			const [server, roomId, ...rest] = JSON.parse(key) as unknown[];
			if (!client || server !== client.url || typeof roomId !== 'string' || rest.length) return 'later';
			const room = session.rooms.find((each) => each.id === roomId);
			// Gone once, it may have been done, its broadcast lost with the connection: the server answers its resend
			// without one (§1.2). It waits for the room's catch-up, which has it, so it shows once answered.
			if (action.sent && room && catchingUp(room)) return 'later';
			// A message only where you're in: one read without joining can't be posted to offline.
			if (action.kind === 'message') return room?.joined ? { room: roomId } : 'gone';
			// A reaction, edit or delete names its message: in a room read without joining (seen again if it isn't open on
			// this connection), it goes as it would have online. A room not listed or kept is gone.
			return room || client.viewRoom(roomId) ? { room: roomId } : 'gone';
		},
		previews: (message) => {
			const dismissed = message.dismissed ?? [];
			const previews = linkPreviews.settle(message.text, dismissed, PREVIEW_WAIT_MS);
			// Not waited for once the page is put away or hidden (`releasePreviewWaits`), as one sent at once isn't.
			if (!previews) return linkPreviews.embeds(message.text, dismissed);
			return awaitPreviews(OUTBOX_PREVIEWS, previews, undefined).then(() => linkPreviews.embeds(message.text, dismissed));
		},
		newest: (roomId) => session.room(roomId)?.timeline.order.at(-1),
		send: (roomId, action, key) => sendQueued(roomId, action, key),
		sent: (_key, action) => {
			if (waited.delete(action.id)) sentQueued += 1;
			// Written: what kept its files here lets them go.
			if (queuedFilesOf(action).length) dropQueuedFiles(queuedFilesOf(action));
		}
	});
	/** What the outbox's wait for a message's previews is kept under in `previewWaits`: no room's, so no Send holds for it. */
	const OUTBOX_PREVIEWS = ' outbox';
	/**
	 * Does a queued action (`outbox`), as request `action.id`, settling with the server's answer; a refusal reads as the
	 * action's own, as online.
	 */
	async function sendQueued(roomId: string, action: QueuedAction, key: string): Promise<unknown> {
		if (!client) throw new ConnectionLost('Not connected', false);
		switch (action.kind) {
			case 'message': {
				const embeds = action.sent?.embeds ?? [];
				const options = {
					...(action.reply ? { replyTo: action.reply } : {}), ...(action.mentions ? { mentions: action.mentions } : {}),
					...(embeds.length ? { embeds } : {}), ...(action.editors ? { ext: SHARED_TEXT } : {}), requestId: action.id
				};
				if (!action.files) return client.send(roomId, action.text, 'markdown', options).promise;
				return sendQueuedFiles(client, roomId, action, key, options);
			}
			case 'reactions':
			case 'edit':
			case 'delete':
				// An edit's or delete's message from before a reload, in a room not loaded yet: loaded back to it first, as a
				// link to it would be, since saving it builds on it. Not there, back to the room's start: a delete of it is done.
				// From before the retention, it isn't loaded, and the server answers for it.
				if (action.kind !== 'reactions' && (await loadedTo(client, roomId, action.target)) === 'absent' && action.kind === 'delete') return {};
				// A reaction made in a room or thread read without joining joins it first, as a post there does (`joinFirst`):
				// the server keeps it either way, but only a member receives it back, so without the join it would vanish. Only
				// one made there: a room left since it was queued, on this device or another, isn't joined again for it.
				if (action.kind === 'reactions' && action.join) {
					const room = session.room(roomId);
					if (room) await joinFirst(client, room);
				}
				// An edit that attaches files writes them as a message's do.
				if (action.kind === 'edit' && action.files) return sendQueuedFiles(client, roomId, action, key, {});
				return changeRequest(client, action).promise;
		}
	}

	/** A queued message or edit with files: saved, then each written, going on from where it got to (`posted`, kept in its place). */
	async function sendQueuedFiles(chat: ChatClient, roomId: string, action: QueuedMessage | QueuedEdit, key: string, options: SendOptions): Promise<unknown> {
		const { sendWithFiles } = await queuedFiles.load().catch(() => {
			throw new RequestTimeout('message');
		});
		const message = async (id: string) => (await loadedTo(chat, roomId, id), chat.message(id));
		return sendWithFiles({ chat, update: (next) => drafts.replaceQueued(key, next), message }, roomId, action, options);
	}

	/**
	 * Message `id` of `roomId` loaded back to, if it isn't loaded, for what a queued action builds on: `absent` when
	 * it isn't there, back to the room's start. Cut short (another load meanwhile, or as far as a quiet one goes) or
	 * failed, the action goes again in a moment, as the same request, rather than reading as refused.
	 */
	async function loadedTo(chat: ChatClient, roomId: string, id: string): Promise<'absent' | undefined> {
		if (chat.message(id)) return undefined;
		const loaded = await loadBack({ rooms: [roomId], message: id, quiet: true });
		if (loaded.end === 'cancelled' || loaded.end === 'failed') throw new RequestTimeout('message');
		return loaded.end === 'absent' ? 'absent' : undefined;
	}

	/** Lets a queued message's files go from this device: written, or discarded. */
	function dropQueuedFiles(files: readonly QueuedFile[]): void {
		void queuedFiles.load().then((loaded) => loaded.dropFiles(files), () => undefined);
	}

	/** The request a reaction, an edit or a delete makes, as request `action.id`. */
	function changeRequest(chat: ChatClient, action: QueuedReactions | QueuedEdit | QueuedDelete): OperationHandle {
		switch (action.kind) {
			case 'reactions':
				return chat.react(action.target, action.emojis, action.id);
			case 'edit':
				return chat.editMessage(action.target, action.text, undefined, action.edits, action.mentions, action.id);
			case 'delete':
				return chat.deleteMessage(action.target, action.id);
		}
	}

	/**
	 * A reaction, an edit or a delete, done to a message in `roomId`: into the room's queue, connected or not, to go in
	 * its turn (`outbox`), at once if nothing's before it. Until the server confirms it, the row shows it as it will be,
	 * dimmed, with its mark (`pending`).
	 */
	function change(roomId: string, action: QueuedReactions | QueuedEdit | QueuedDelete): void {
		if (!client || (!canCompose && !canQueue)) return;
		const key = draftKey(roomId);
		// After an edit whose files are being readied, so that what it merges with follows it.
		afterFiling(key, () => {
			// A delete drops what waited to change its message: files an edit of it attached go with it.
			const before = drafts.queuedIn(key).flatMap(queuedFilesOf);
			drafts.queue(key, action);
			const after = new Set(drafts.queuedIn(key).flatMap(queuedFilesOf).map((file) => file.key));
			const dropped = before.filter((file) => !after.has(file.key));
			if (dropped.length) dropQueuedFiles(dropped);
			outbox.flush();
		});
	}

	/** What a queued row quotes of the message it changes: its sender, and a line of it. */
	function aboutMessage(event: MessageRecord): QueuedAbout {
		return { text: messageSnippet(event), who: senderName(event) };
	}
	// Connected again, with the rooms listed: what was queued here, or before a reload, goes.
	/** The server whose kept drafts have been looked through for messages waiting to send, while it stays ready. */
	let recalledFrom: string | undefined;
	/** Whether the files kept for queued messages have been looked through this visit (`sweepFiles`). */
	let swept = false;
	/** The files every queue here names. */
	function queuedFileKeys(): string[] {
		return [...drafts.allQueued.values()].flat().flatMap((action) => queuedFilesOf(action).map((file) => file.key));
	}
	$effect(() => {
		if (!session.ready || !session.roomsListed || !client) {
			recalledFrom = undefined;
			return;
		}
		const server = client.url;
		if (recalledFrom !== server) {
			recalledFrom = server;
			// The panes' own: a room's edit (its title and description) is kept beside them, for the room's settings.
			untrack(() => drafts.recallAll((key) => isPaneDraftKey(key) && draftServer(key) === server));
			// Files kept for messages that went, or were taken back, as the page was left: let go, once.
			if (queuedFilesKept() && !swept) {
				swept = true;
				untrack(() => void queuedFiles.load().then((loaded) => loaded.sweepFiles(new Set([...keptQueuedFileKeys(), ...queuedFileKeys()])), () => undefined));
			}
		}
		// Again as each room's catch-up ends: what waited for it goes (`placeOf`).
		void catchingUpIds;
		if (drafts.queuedKeys.length) untrack(() => outbox.flush());
	});
	$effect(() => () => outbox.dispose());
	/** The open pane's description over it (DescriptionSheet), read or edited; an edit kept as a draft as the composer's are. */
	const roomEdit = new RoomEdit(editDraftKey, draftKeeper);
	// The update notice, in the layout, says when reloading would lose a draft.
	$effect(() => {
		pageDrafts.current = drafts;
		return () => {
			if (pageDrafts.current === drafts) pageDrafts.current = undefined;
		};
	});
	/** The timeline's scroll: following the latest, keeping your place, opening at the New divider (`TimelineViewport`). */
	const viewport = new TimelineViewport({
		get client() { return client; },
		get paneRoom() { return paneRoom; },
		get olderSource() { return olderSource; },
		get timeline() { return timeline; },
		get messages() { return messages; },
		get you() { return session.you; },
		get paneHeldBack() { return paneHeldBack; },
		get paneCatchingUp() { return paneCatchingUp; },
		get paneCaughtUp() { return paneCaughtUp; },
		get visible() { return presence.visible; },
		mentions,
		readThrough: (room) => readPositions.through(room, session.you, true)
	});
	/**
	 * Older history loading from the server, one job at a time under the job bar, for a quote, a link or a jump to a
	 * message from further back than its room has loaded: into what this device keeps where it keeps it.
	 */
	const backfill = new Backfill({
		get client() { return client; },
		get keeper() { return sessionKeeper(); },
		room: (id) => session.room(id),
		kept: async (id) => {
			const keeper = sessionKeeper();
			const you = session.you?.user_id;
			return keeper && client && you !== undefined ? (await keeper.keptMessages(client.url, you, [id])).get(id) : undefined;
		}
	});
	/** Messages a far jump loaded and left undrawn until asked for (`HistoryGaps`). */
	const gaps: HistoryGaps = new HistoryGaps({
		get pane() { return paneRoom; },
		get scope() { return client && `${client.url}\n${session.you?.user_id ?? ''}`; },
		room: (id) => session.room(id),
		holdPlace: <T,>(work: () => Promise<T>): Promise<T> => viewport.holdPlace(work)
	});
	/** Replies' quoted messages: loaded here, kept on this device, or loaded back to (`Quotes`). */
	const quotes = new Quotes({
		get server() { return client?.url; },
		get you() { return session.you?.user_id; },
		get keeper() { return sessionKeeper(); },
		backfill,
		room: (id) => session.room(id),
		loaded: resolveMessage,
		loadBack: (ask) => loadBack(ask)
	});
	/** Its scroll handler, handed to the list's `onscroll` as it is: through `viewport.` it would be wrapped, a call more per scroll event. */
	const trackScroll = viewport.trackScroll;
	/** Notifications on this device (one setting with push, below): this page's own, while it's open. */
	let notificationsEnabled = $state(false);
	/** Notifications were turned on or off on this device, or the offer to turn them on answered: it isn't made again. */
	let notificationsChoiceMade = $state(true);
	/** The offer to turn notifications on (NotifyPrompt), at the first mention or reply or at sign-in in an installed app, while it waits for an answer. */
	let notifyOffer = $state<Partial<NonNullable<Alerts['offer']>> | undefined>();
	let notificationState = $state<NotificationPermissionState>(notificationPermission());
	/** The server the client is on (`client.url`), kept as page state. */
	let serverUrl = $state('');
	/** Push per account (§4.9), and this browser's one subscription between them. */
	const pushSettings = new PushSettings({ setBadge: (unread) => void setAppBadge(navigator, unread) });
	/**
	 * The signed-in account (`webPushAccount`), not a guest: a guest's identity ends with its
	 * connection, so there is no one to push to. A reconnect keeps it.
	 */
	let pushAccount = $derived(session.you && (session.snapshot.passkeySession || session.snapshot.keptSession) ? webPushAccount(serverUrl, session.you.user_id) : undefined);
	/** The server's VAPID key, offered to a signed-in account. */
	let webPushServerKey = $derived(pushAccount ? webPushKey(session.server) : undefined);
	let webPushActive = $derived(pushSettings.isOn(pushAccount) && notificationState === 'granted');
	/**
	 * While push is on for the account, its rooms' titles are kept for the service worker, which names a pushed room by
	 * them. The code that keeps them loads the first time push is on, not with the app.
	 */
	let pushTitles: Promise<PushTitles> | undefined;
	$effect(() => {
		const pushId = webPushActive ? accountPushId : undefined;
		const rooms = pushId ? session.rooms : undefined;
		// Never on: nothing was kept to forget.
		if (!pushId && !pushTitles) return;
		pushTitles ??= import('$lib/ui/push-titles').then(({ PushTitles }) => new PushTitles());
		pushTitles.then((titles) => titles.keep(pushId, rooms)).catch(() => (pushTitles = undefined));
	});
	/**
	 * Notifications on this device, one setting: the page's own while Apron is open, and push
	 * for this account while it's closed. On if either is, so a choice made with the two
	 * switches before carries over; and only while still allowed, since the browser's
	 * permission can be revoked or reset behind the setting.
	 */
	let notificationsActive = $derived((notificationsEnabled || webPushActive) && notificationState === 'granted');
	/**
	 * The server keeps your read cursors (capability `activity`, §4.6, and no `read_cursors: false`), which carry what
	 * you read on other devices: only then do unread counts and mentions from before this page saw a room count, as
	 * otherwise what you read elsewhere would count again here.
	 */
	let syncsReads = $derived(Boolean(session.snapshot.capabilities.activity) && serverSettings(session.server).read_cursors);
	/**
	 * Push is on for this account, but the subscription is another account's, on
	 * a server with another key, that still has push on: that server's host. It
	 * moves here only when push is turned on here again, so two tabs don't take
	 * it back and forth.
	 */
	let webPushHeldBy = $derived.by(() => {
		const server = webPushActive ? pushSettings.heldBy(pushAccount, webPushServerKey) : undefined;
		return server === undefined ? undefined : serverLabel(server) || 'another server';
	});
	/** Bumped when a choice of what to notify about is saved, here or in another tab, so it is read again. */
	let notifyScopesSaved = $state(0);
	/** Who that choice is kept for: the signed-in account, or this server's guests. */
	let notifyKey = $derived(notifyAccount(serverUrl, pushAccount ? session.you?.user_id : undefined));
	/** What to notify about, for desktop notifications and push alike. */
	let notifyScopes = $derived.by(() => {
		void notifyScopesSaved;
		return notifyScopesOf(loadNotifyScopes(notifyKey));
	});
	/** The triggers the server pushes for (§4.9.2), and the `triggers` push sends: the checked ones of them. */
	let webPushOffered = $derived(offeredTriggers(session.server));
	let webPushTriggers = $derived(pushTriggers(notifyScopes, webPushOffered));
	/** Why push doesn't work: the browser couldn't subscribe, or the server refused the registration. */
	let webPushError = $derived(pushSettings.error ?? session.snapshot.pushError);
	/** How the server's deliveries to this browser go (§4.9.1): the same object while they go the same way. */
	let webPushStatus = $derived(session.snapshot.pushStatus);
	let webPushAvailable = $state(false);
	/** Apron runs as an installed app (`isStandalone`), as it loaded. */
	let runsInstalled = $state(false);
	/** Notifications are paused until then (§4.5 `mute`, as the server's `status` says). */
	let pausedUntil = $derived(session.snapshot.mutedUntil);
	/**
	 * This page stays quiet (no desktop notifications, chime or title flash):
	 * paused, or your status is `dnd`, which silences like a pause (§4.5).
	 */
	let silenced = $derived(pageSilenced(pausedUntil, session.you?.status));
	/** Pausing needs capability `status` and a signed-in account (a guest's `user_id` ends with its connection). */
	let canPause = $derived(session.server?.capabilities?.includes('status') === true && pushAccount !== undefined);
	/** Chromium's offer to install Apron, kept for the push setting's Install app button and the install offer. */
	let installPrompt = $state<InstallPromptEvent | undefined>();
	/** The offer to add Apron to the Home Screen (InstallPrompt) was answered on this device, or Apron was installed. */
	let installAnswered = $state(true);
	/** A phone's session has been up for INSTALL_OFFER_AFTER_MS: the install offer may be made. */
	let installOfferDue = $state(false);
	/** How this phone puts Apron on its Home Screen, while it's not running from there. */
	let installHow = $derived(runsInstalled ? undefined : installWay(Boolean(installPrompt)));
	/** Installed, Apron could alert this device while it's closed, as it can't before: an iPhone or iPad, signed in where push works. */
	let installAlerts = $derived(needsHomeScreen() && Boolean(webPushServerKey));
	/** The install offer, while it waits for an answer: one offer at a time, so not while notifications are offered. */
	let installOffer = $derived(installOfferDue && !installAnswered && !notifyOffer ? installHow : undefined);
	/** The account's `push_id` (§4.9): it names the account in pushed payloads and in message notifications. */
	let accountPushId = $derived(pushSettings.accountPushId);
	/** A pushed room to open once it is listed, if its `push_id` is this account's. */
	let pushRoom = $state<Pick<PushTarget, 'roomId' | 'pushId' | 'messageId'> | undefined>();
	/** A room, thread or message the page's URL named when it opened, to open once its server lists its rooms. */
	/** A destination to open: a link's, or a search result's (`searched`). */
	let linked = $state<(Destination & { server: string; room: string; searched?: boolean }) | undefined>();
	/**
	 * What a link's `room` was found to be, by server and room: the parent of a
	 * thread, `null` for a room that isn't one, or `undefined` while it is looked up.
	 */
	const linkedParents = new Map<string, string | null | undefined>();
	/** The connect screen is up for a link's server: it can be cancelled even before this server is ready. */
	let offeringLink = $state(false);
	/** The page opened on a link's server, offered, and hasn't connected anywhere yet: staying connects to its own,
	 * unless another window has that (`stayAfterOffer`). */
	let awaitingOffer = false;
	/** How long a pushed room waits for its account and rooms before it is dropped. */
	const PUSH_ROOM_WAIT_MS = 30_000;
	/** Tells this tab's notifications apart from other tabs' when the service worker relays a click. */
	const tabId = Math.random().toString(36).slice(2);
	const selection = new MessageSelection();
	/** The rooms list's width and whether it's collapsed. */
	const sidebar = new SidebarLayout({ side: 'left', ...ROOMS_LIST_WIDTHS, load: loadSidebarPrefs, save: saveSidebarPrefs });
	/** The member list's width and, on wide screens, whether it's collapsed. */
	const memberList = new SidebarLayout({ side: 'right', ...MEMBER_LIST_WIDTHS, load: loadMemberListPrefs, save: saveMemberListPrefs });

	/** `/__preview` passes its in-memory server's sockets, and `/archive` those of the server reading an archive; every other visit connects for real. */
	let { webSocketFactory }: { webSocketFactory?: WebSocketFactory } = $props();
	/** Against the in-memory server: no backend to pick, and nothing remembered. */
	const previewMode = untrack(() => webSocketFactory !== undefined);

	let client = $state<ChatClient | undefined>();

	/** How many actions queued while the connection was down have gone since it came back: what "Back online" counts. */
	let sentQueued = $state(0);
	/** What was queued when the connection was last ready: it waited for it. */
	let waited = new Set<string>();
	$effect.pre(() => {
		if (!session.ready) return;
		untrack(() => (waited = new Set([...drafts.allQueued.values()].flatMap((queue) => queue.map((action) => action.id)))));
	});

	/** A room catching up after a reconnect: what it missed meanwhile is on its way. */
	const catchingUp = (room: RoomSnapshot) => room.recovering || (room.resumed === true && room.loading);
	/** Some room is: once none is, what waited for it goes (`placeOf`). */
	/** The rooms catching up now, as one string: it changes as any of them is done, and only then. */
	let catchingUpIds = $derived.by(() => {
		// A loop, `catchingUp` inline: it runs with each snapshot, over every room.
		let ids = '';
		for (const room of session.rooms) if (room.recovering || (room.resumed === true && room.loading)) ids += `${room.id} `;
		return ids;
	});

	/** Everything not confirmed yet, where it shows: each row's marks, the pane's tail, the sidebar's counts. */
	const pending = new PendingIndex();
	$effect(() => () => pending.close());
	/**
	 * Where each key with something pending is (its room, and the room it's counted under in the sidebar): the same
	 * object while it is, so a message in one of those rooms doesn't run the index again.
	 */
	let lastPlaces: ReadonlyMap<string, { roomId: string; sidebarRoom: string }> = new Map();
	let pendingPlaces = $derived.by((): ReadonlyMap<string, { roomId: string; sidebarRoom: string }> => {
		const server = client?.url;
		const places = new Map<string, { roomId: string; sidebarRoom: string }>();
		for (const key of drafts.allQueued.keys()) {
			const [at, roomId, ...rest] = JSON.parse(key) as unknown[];
			if (at !== server || typeof roomId !== 'string' || rest.length) continue;
			places.set(key, { roomId, sidebarRoom: session.room(roomId)?.parentRoomId ?? roomId });
		}
		const was = lastPlaces;
		const same = was.size === places.size && [...places].every(([key, place]) => was.get(key)?.roomId === place.roomId && was.get(key)?.sidebarRoom === place.sidebarRoom);
		return (lastPlaces = same ? was : places);
	});
	$effect.pre(() => {
		const input = { queues: drafts.allQueued, holds: outbox.holds, places: pendingPlaces };
		// Only what it's given: the index's own state, which it reads to keep what's alike, isn't a reason to run again.
		untrack(() => pending.update({ queues: input.queues, holds: input.holds, place: (key) => input.places.get(key) }));
	});

	// Read Receipts on this device: off, your cursor in a private room isn't sent where the server would show it.
	$effect(() => client?.setReadReceipts(receiptSettings.on));
	let serverInput = $state('');
	let displayName = $state('');
	/** The `user_id`s the composer's chips mention (§3.5), sent as `body.mentions`. */
	let composerMentions = $state<string[]>([]);
	/**
	 * A message Send holds back while it adds whom it mentions who isn't in the room or thread (the line over the
	 * composer, ticked): it goes once they're in. `text` and `files` (the staged files' ids): the draft as it was sent,
	 * which goes only if it is still that draft.
	 */
	let mentionAdding = $state<{ roomId: string; userIds: string[]; text: string; files: string } | undefined>();
	/**
	 * Sent messages waiting, at most PREVIEW_WAIT_MS, for their link previews not yet here (`awaitPreviews`), by
	 * room, each with what lets it go at once: Send holds in its room meanwhile, so what is sent next there goes
	 * after it, and hiding or leaving the page lets them all go (`releasePreviewWaits`), as if sent just before.
	 */
	let previewWaits = $state.raw<ReadonlyMap<string, () => void>>(new Map());
	/**
	 * A message held back at Send because it mentions people and holds a checklist: the ask whether they may edit its
	 * text (`ext:editors`, EditorsPrompt), until it's answered, put away, the draft changes, or the pane does. `added`:
	 * whom Send added first, which it goes on to mention; `text` and `files` as `mentionAdding`'s.
	 */
	let editorsAsk = $state<{ roomId: string; userIds: string[]; added: string[]; text: string; files: string } | undefined>();
	let connectOpen = $state(false);
	/** Disconnected from the server pane: the connect screen can't be cancelled back to it. */
	let disconnected = $state(false);
	/**
	 * Another window of this browser took this server (`ServerClaim`): the client has stopped, and the page says so
	 * until Use here takes it back. The server whose connection that window took.
	 */
	let elsewhere = $state<string | undefined>();
	/** The sign-in scheme the connect screen opens with, when something asked for one. */
	let connectScheme = $state<Scheme | undefined>();
	/** The connect screen opens at choosing a server (a new one, or a link's), rather than at signing in to the one in it. */
	let connectChoosing = $state(false);
	/** Opened from Connect to another server…: another server than this one opens in a new tab (`connectInNewTab`). */
	let connectNewTab = $state(false);
	let recentServers = $state<RecentServer[]>([]);
	let passkeyUnavailable = $state<string | undefined>();
	let highlightedId = $state<string | undefined>();
	/** The message the open pane's composer is editing (`drafts.edit`), kept with the pane's draft. */
	let editingId = $derived(drafts.edit?.id);
	let editor = $state<{ isExpanded(): boolean; isGrown(): boolean; focus(): void } | undefined>();
	/**
	 * The room picker is open (`RoomPickerDialog`): for where the open thread moves (Move thread to…, §4.2.4), or the
	 * picked messages (Move to…, §4.4), with what it's for (`$lib/ui/room-picks`) and what a pick does.
	 */
	let picker = $state.raw<{ preset: RoomPicks.RoomPick; onpick: (roomId: string) => void } | undefined>();
	/** The Edit form for the open room or thread (its title and description). */
	/** Search is open (`SearchDialog`), at its rooms and threads or at its messages. */
	let searchMode = $state<'rooms' | 'messages' | undefined>();
	/** The keyboard shortcuts' overlay (`?`) is open. */
	let shortcutsOpen = $state(false);
	/**
	 * Sign-in links (§4.11.2): one of no proposal this browser made waits for the viewer's answer (`asked`), one
	 * for an addition proposed here for its account's session (`addition`), and why one didn't sign in (`failure`).
	 * And a server's sign-in page that sent this tab back (§4.12): an addition or a passkey waits for the session
	 * whose connection takes its code (`returned`).
	 */
	const links = new SignInLinks({
		client: () => client,
		feedback,
		findProposal: (state) => findProposal(state),
		// Another account from here on: the view held for the current one goes, and on this
		// server it is signed out of, push going off for it as a sign-out does.
		beforeSwitch: (switched) => (switched ? leaveBackend() : signedOut()()),
		signedIn: (server, switched, named) => {
			// Only now is a switch to the link's server remembered, and the server listed as recent.
			if (switched) {
				serverInput = server;
				saveServerUrl(server);
			}
			// Named on the server's page (an external sign-in): what the account is called from here on.
			if (named) {
				displayName = named;
				saveDisplayName(named);
			}
			connected();
		},
		failed: ({ server, scheme }) => {
			// The connect screen can start again, on the link's server, which is not remembered unless that works.
			serverInput = server;
			connectScheme = scheme;
			connectChoosing = false;
			connectNewTab = false;
			connectOpen = true;
		}
	});
	/** The open thread's `room_id`; undefined in the room view. */
	let activeThread = $state<string | undefined>();
	/** The toast for the last thread that failed to load, cleared once it no longer applies. */
	let threadError: Feedback | undefined;
	/** The end of a wait on sending whose notice was put away (a wait of hours can outlast the visit). */
	let dismissedSendWait = $state<number | undefined>();
	/** The same for a wait on uploads. */
	let dismissedUploadWait = $state<number | undefined>();
	let selectedRoomId = $state<string | undefined>();
	/** A thread this viewer created (`startThread`, `createThread`), opened once its `room_update` has arrived. */
	let pendingOpen = $state<PendingThread | undefined>();
	/** A room or thread joined from the directory or just created, opened once its `room_update` has arrived. */
	let pendingJoin = $state.raw<PendingJoin | undefined>();
	/** The NewThreadDialog, asking for a new thread's title and description, until it closes. */
	let newThread = $state<NewThread | undefined>();
	/** Threads this page started, by the message they were started from: Start thread again opens the same one. */
	const startedThreads = new Map<string, string>();
	let mobilePane = $state<'rooms' | 'main'>('main');
	/** Wide screens give the member list a column of its own; narrower ones overlay it on the conversation. */
	let memberListWide = $state(false);
	/** One pane at a time (under 720px). */
	let narrow = $state(false);
	/** The narrow overlay, closed until asked for. */
	let memberListOverlay = $state(false);
	/**
	 * The column is shown as last left (collapsed or not, and its width),
	 * remembered for the next visit; the overlay isn't.
	 */
	let memberListOpen = $derived(memberListWide ? !memberList.collapsed : memberListOverlay);
	/** The rooms list's column and the member list's, as the grid sizes them: 0 while shut. */
	let roomsTrack = $derived(sidebar.collapsed ? 0 : sidebar.width);
	let membersTrack = $derived(memberListWide && memberListOpen ? memberList.width : 0);
	/** Side panels slide only once the page is up, so the layout kept from the last visit doesn't animate in. */
	let slidesReady = $state(false);
	/** `narrow` and the panels' kept layout are read (on mount): until then nothing says which panels show. */
	let layoutKnown = $state(false);
	/**
	 * The open pane has drawn what it opened with (its messages, or that there are none) and that has painted: the
	 * panels out of sight wait for it to draw their rows (`sideDrawn`, `memberRowsDrawn`), so the first screen comes first.
	 */
	let firstScreenDrawn = $state(false);
	/** The rooms list shows: on a phone, as the pane in view; wider, unless shut. */
	let sideShown = $derived(layoutKnown && (narrow ? mobilePane === 'rooms' : !sidebar.collapsed));
	/**
	 * The rooms list draws its rooms once it shows, or once the first screen has drawn if it's hidden (behind a phone's
	 * conversation, or shut), and keeps them, hidden again (and where they were scrolled to): hidden, nobody can see,
	 * find or reach them meanwhile. Kept in a memo, not state. `firstScreenDrawn` is read first, so the derived always
	 * reads something: one that reads nothing is worked out again at every read.
	 */
	let sideKept = false;
	let sideDrawn = $derived(firstScreenDrawn || (sideKept ||= sideShown));
	/** The member list's rows, the same: from when it opens, or the first screen has drawn while it's shut. */
	let memberRowsKept = false;
	let memberRowsDrawn = $derived(firstScreenDrawn || (memberRowsKept ||= memberListOpen));
	let composer = $state<Composer | undefined>();
	/** The height the app takes (`trackKeyboard`): the window's, or what an on-screen keyboard leaves of it. */
	let appHeight = $state(Infinity);
	let memberListToggle = $state<PanelToggle | undefined>();
	/**
	 * The room your typing indicator may show in. A pause lets it run out by itself (`TYPING_TIMEOUT_S`) rather than
	 * end it: a stop and a restart for each pause would spend the server's typing allowance on one long draft.
	 */
	let typingIn: { room: string } | undefined;
	/** The last read whose notifications were closed (account, server, room, message), so each closes once. */
	let closedThrough: string | undefined;
	/**
	 * Per account's `push_id`: how far this page read each room itself, and how
	 * far a read elsewhere closed its notifications here (`readElsewhere`).
	 */
	const elsewhereReads = new Map<string, { own: Map<string, string>; closed: Map<string, string> }>();
	const elsewhereFor = (pushId: string) => {
		let reads = elsewhereReads.get(pushId);
		if (!reads) elsewhereReads.set(pushId, reads = { own: new Map(), closed: new Map() });
		return reads;
	};
	/** Numbers staged files, so each can be taken off its draft. */
	let stagedCount = 0;
	let highlightTimer: ReturnType<typeof setTimeout> | undefined;

	let snapshot = $derived(session.snapshot);
	$effect(() => {
		if (!session.error) untrack(() => (dismissedError = undefined));
	});
	/** The top-level room open in the pane (or behind the open thread). */
	let activeRoom = $derived(session.activeRoom);
	/** The active room's threads: the joined ones, then those listed as not joined, which get cards too. */
	let threadSource = $derived(session.threadSource(activeRoom?.id));
	// Kept entry by entry while each says the same (`steady`), as the timeline's items are: not state, only what was last worked out.
	let lastThreads: ThreadEntry[] = [];
	let threads = $derived((lastThreads = steady(lastThreads, threadEntries(threadSource.rooms, activeRoom?.id, threadSource.directory))));
	/** The sidebar lists joined threads, and a thread open without joining while it is open. */
	let listedThreads = $derived(threads.filter((entry) => entry.joined || entry.id === activeThread));
	/** The open thread, joined or read without joining; the client holds either as a room. */
	let activeThreadEntry = $derived(activeThread && session.room(activeThread) ? threads.find((entry) => entry.id === activeThread) : undefined);
	let threadRoom = $derived(activeThreadEntry ? session.room(activeThreadEntry.id) : undefined);
	/** The open thread's room as its live record says: another room than the one open once it moved (§4.2.4). */
	let activeThreadParent = $derived(activeThread ? session.room(activeThread)?.parentRoomId : undefined);
	// Before the pane draws, so it never shows the moved thread as gone from its old room: as it moves, and when Back
	// returns to it under the room it was in.
	$effect.pre(() => {
		const parent = activeThreadParent;
		const thread = activeThread;
		if (thread && parent !== undefined && selectedRoomId !== undefined && parent !== selectedRoomId) untrack(() => followMovedThread(parent, thread));
	});
	/** The room the pane shows and the composer posts to: the open thread (itself a room), else the room. */
	/**
	 * The rooms whose thread listing (`room_list` with their `parent_room_id`) has settled on this connection.
	 * Until the open room's has, its messages wait with it (a held copy, or placeholders), so the thread cards
	 * don't arrive on their own afterwards and shift the timeline. Once per room: switching back doesn't wait.
	 */
	let threadsListed = $state<readonly string[]>([]);
	let awaitingThreads = $derived(Boolean(session.ready && session.canManageRooms && session.activeRoomId && !threadsListed.includes(session.activeRoomId)));
	/** Who the rooms in `threadsListed` were listed for. */
	let threadsListedFor: string | undefined;
	// These two run before the page renders (`$effect.pre`), in this order: the listing goes out as soon as the room
	// is known, a round trip sooner than once the page has drawn the rooms that came with it.
	$effect.pre(() => {
		// The client keeps its thread listings through a dropped connection (`disconnectedAt`) and refreshes them
		// behind it, so a reconnect doesn't hold the room back again. A new session (a restart, signing out, another
		// account) starts over.
		const userId = session.snapshot.you?.user_id;
		if (!session.ready && session.snapshot.disconnectedAt === undefined) threadsListed = [];
		else if (userId !== undefined && userId !== threadsListedFor) {
			if (threadsListedFor !== undefined) threadsListed = [];
			threadsListedFor = userId;
		}
	});
	$effect.pre(() => {
		const roomId = session.ready && session.canManageRooms ? session.activeRoomId : undefined;
		// Read as state: the rooms forgotten above (another account signing in on this connection, a guest's passkey)
		// are asked for again, though the session stayed ready and the room open. Nothing else would ask, and the room
		// would wait for its threads for good, on the copy held from before.
		if (!roomId || !client || threadsListed.includes(roomId)) return;
		let current = true;
		const settle = () => { if (current && !threadsListed.includes(roomId)) threadsListed = [...threadsListed, roomId]; };
		// The Sidebar asks for the same listing; the client shares one request.
		untrack(() => client!.listRooms(roomId)).then(settle, settle);
		// A slow listing holds the room back for this long at most.
		const cap = setTimeout(settle, THREADS_WAIT_MS);
		return () => { current = false; clearTimeout(cap); };
	});
	$effect(() => session.awaitThreads(awaitingThreads ? session.activeRoomId : undefined));

	/** The view kept on this device for the next visit: only for a session saved here (a passkey or email account). */
	const viewKeeper = new ViewKeeper({ enabled: !previewMode });
	/**
	 * The history kept on this device (`$lib/history`), for a session saved here: restored before the client
	 * connects, so a reload goes on as a reconnect does. None against an in-memory server.
	 */
	let historyKeeper = $state.raw<HistoryKeeper | undefined>();
	/** The retention the keeper was last told: Preferences changes it. */
	let keptRetention: string | undefined;
	$effect(() => {
		const retention = historySettings.retention;
		if (!historyKeeper || keptRetention === undefined || retention === keptRetention) return;
		keptRetention = retention;
		void historyKeeper.setRetention(historySettings.ms);
	});
	function keepView(): void {
		void viewKeeper.keep(client, untrack(() => session.keepable), untrack(() => session.snapshot.you));
	}
	$effect(() => {
		if (!session.keepable) return;
		const timer = setTimeout(keepView, viewKeeper.wait());
		return () => clearTimeout(timer);
	});
	/** The open thread as the pane shows it: its copy held from before (a reload) while the live one loads, as the room's. */
	let shownThreadRoom = $derived(session.heldCopy(threadRoom) ?? threadRoom);
	/**
	 * The room or thread open. One with nothing to show yet (not opened since the connection went, held from before a
	 * reload, or still loading) shows what this device holds of it (`keptTimeline`), as it was, until the live one
	 * replaces it, connected or not: what's here shows at once, rather than waiting on the server. One the device holds
	 * nothing of shows as it is, empty. One derived, reading the room once: a second way to it would have every change
	 * to the room reach what reads `paneRoom` twice.
	 */
	let paneRoom = $derived.by(() => {
		const room = activeThread ? shownThreadRoom : activeRoom;
		if (!client || !room || room.timeline.order.length) return room;
		// Read again once the client brings in what this device kept, which may come after the page asked.
		void session.keptRestores;
		const timeline = client.keptTimeline(room.id);
		return timeline ? { ...room, timeline } : room;
	});
	/** The message being edited, in the composer's place (`MessageEditor`). */
	let editingEvent = $derived(editingId ? (paneRoom?.timeline.events[editingId] ?? resolveMessage(editingId)) : undefined);
	/** The live thread or room whose older pages load as the reader scrolls back: not a copy held from before. */
	let olderSource = $derived(activeThread ? threadRoom : session.activeRoomHeld ? undefined : session.room(session.activeRoomId));
	/** What's new in the rooms and threads other than the one being read, as the rooms list counts it: the phone header's back button shows it. */
	let unreadElsewhere = $derived(countElsewhere(unread.byRoom, paneRoom?.id));
	/** What the tab title and the app badge count: unread messages outside muted rooms, and mentions of you in them. */
	let unreadAlerting = $derived(unread.alerting + mutedMentions(unread.muted, mentions.byRoom));
	let mentionsElsewhere = $derived(countElsewhere(mentions.byRoom, paneRoom?.id));
	/** The waits the server asked for (`retry_after`) that are on, as the client holds them. */
	let limits = $derived(session.limits ?? {});
	/** The pane's history waits out a refused `history`, which every room's history shares: it waits, then loads by itself. */
	let historyWait = $derived(paneRoom?.limited ? limits.history : undefined);
	/**
	 * Sending waits out a refused `message`, with files or without, or a `write` wait (`ext:limits`), the longer if both
	 * are on: Send counts down, and the draft stays. A reaction, join or the like that a `write` wait holds back is toasted.
	 */
	let sendWait = $derived(limits.write && limits.write.until >= (limits.message?.until ?? 0) ? limits.write : limits.message);
	/** `sendWait`'s notice, unless it was put away. */
	let sendNotice = $derived(sendWait && sendWait.until !== dismissedSendWait ? sendWait : undefined);
	/** An `upload` wait (`ext:limits`) holds back only messages with files: Send counts down while files are attached, and text goes. */
	let uploadWait = $derived(limits.upload);
	/** `uploadWait`'s notice, unless it was put away. */
	let uploadNotice = $derived(uploadWait && uploadWait.until !== dismissedUploadWait ? uploadWait : undefined);
	/** Where Send counts down to: the wait that holds back this draft, the longer one if both do. */
	let composerWait = $derived(Math.max(sendWait?.until ?? 0, drafts.files.length ? (uploadWait?.until ?? 0) : 0) || undefined);
	/**
	 * The open pane is catching up: its history is recovering or loading, or it shows a copy held from before
	 * (a reconnect, or a reload) until the live one replaces it. The timeline says so at its foot.
	 */
	let paneCatchingUp = $derived(Boolean(paneRoom && (paneRoom.recovering || paneRoom.loading || historyWait || session.showingHeld || (activeThread ? shownThreadRoom !== threadRoom : session.activeRoomHeld || awaitingThreads))));
	/** The open pane has what the server has: this connection's rooms are listed, and it isn't catching up. */
	let paneCaughtUp = $derived(session.roomsListed && !paneCatchingUp);
	/** `paneCatchingUp`, as the floating pill shows it: only once it outlasts a moment, then for a moment at least. */
	let checkingShown = $state(false);
	const checking = new SettleFlag((on) => (checkingShown = on));
	// Checking for what came meanwhile, once there is a connection to check over: while reconnecting, or connecting
	// with the view from before up (a reload), nothing can be, and the header's line says it's on its way (the account
	// bar too, and the pill under the header once a reconnect stalls). None while a hidden tab waits to reconnect, nor
	// for the way back's first moments, so a quick way back (as most are, coming back to the tab) shows nothing.
	$effect(() => checking.set(session.connection === 'connected' && !session.reconnectQuiet && !session.waitingToReconnect && !session.offlineShown && paneCatchingUp));
	$effect(() => () => checking.dispose());
	/**
	 * The connection is in doubt where you can see it: the room header's thin moving line. A socket checked after the
	 * page came back, which may have died while it was away, or the way back from one that did, through its first
	 * quiet moments too, when nothing else says so (on a phone, nothing at all says "Reconnecting…": the account bar
	 * is in the hidden sidebar). Only once it outlasts `CONNECTION_LINE_AFTER_MS`, so a socket found alive shows
	 * nothing. Once shown, it stays while the open pane catches up over the connection that's back, until the
	 * timeline's pill takes over, so the two meet with no gap; it stops for the stalled reconnect's pill (back once that's
	 * put away) or offline, and never shows with the timeline's. After a reload, the first connection runs it too, with
	 * the view from before up. Other rooms catching up don't run it: the open one is current, and the rooms list marks which.
	 */
	let connectionLineShown = $state(false);
	/** What `ConnectionNotice`'s pill was put away for (`pillKey`). */
	let connectionDismissedFor = $state<string>();
	/** The stalled reconnect's pill shows, until put away. Read only once it has stalled: not with each message. */
	const stallPillShown = $derived(session.reconnectNeedsAttention && connectionDismissedFor !== pillKey(session));
	const connectionLine = new SettleFlag((on) => (connectionLineShown = on), CONNECTION_LINE_AFTER_MS);
	// The doubt first: settled, as nearly always, nothing else is read, so the effect doesn't run again with each message.
	$effect(() => connectionLine.set((session.connectionInDoubt || ((session.reconnectQuiet || (connectionLineShown && session.connection === 'connected')) && paneCatchingUp)) && !stallPillShown && !session.offline && !checkingShown && Boolean(paneRoom)));
	$effect(() => () => connectionLine.dispose());
	/**
	 * The header's line, never with the pill that takes over from it, the timeline's or the stall's: it stops as that
	 * shows, rather than lingering. One value: the header's props are read again together.
	 */
	const headerLineShown = $derived(connectionLineShown && !checkingShown && !stallPillShown);
	/**
	 * The page said the connection was down (offline, or a way back that stalled): once it's back and the open room has
	 * caught up, it says so for a moment (`backOnline`), with what came meanwhile in the open room and what went from the
	 * queue. A quiet reconnect, which said nothing, says nothing coming back either. `room` and `logId`: the open room
	 * and its newest message when the page first said so, to count what came after.
	 */
	let outage = $state.raw<{ room?: string; logId?: string; sentBefore: number } | undefined>();
	$effect(() => {
		if (!session.offlineShown && !session.reconnectNeedsAttention) return;
		untrack(() => {
			if (outage) return;
			const last = messages[messages.length - 1];
			outage = { room: paneRoom?.id, logId: last?.log_id, sentBefore: sentQueued };
		});
	});
	/**
	 * "Back online", and what came and went meanwhile: shown for BACK_ONLINE_MS once the way back is over. The queue
	 * starts going as the connection is ready, so what it sent counts as it goes, and the pill stays while it does.
	 */
	let backOnlineSince = $state.raw<{ came: number; sentBefore: number } | undefined>();
	const backOnline = $derived.by(() => {
		if (!backOnlineSince) return undefined;
		const { came } = backOnlineSince;
		const sent = sentQueued - backOnlineSince.sentBefore;
		return ['Back online', ...(came ? [`${came} new ${came === 1 ? 'message' : 'messages'}`] : []), ...(sent ? [`${sent} sent`] : [])].join(' · ');
	});
	let backOnlineTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		// Not while a check of the socket that is still connected has stalled: that's still the way down.
		if (!outage || !session.ready || paneCatchingUp || checkingShown || session.reconnectNeedsAttention) return;
		untrack(() => {
			const was = outage!;
			outage = undefined;
			const came = was.room === paneRoom?.id && was.logId !== undefined
				? messages.filter((event) => compareLogIds(event.log_id, was.logId!) > 0 && !isOwn(event, session.you)).length
				: 0;
			backOnlineSince = { came, sentBefore: was.sentBefore };
		});
	});
	$effect(() => {
		if (!backOnlineSince) return;
		// Counted from the last one sent: shown while the queue goes, and for a moment after.
		void sentQueued;
		clearTimeout(backOnlineTimer);
		if (outbox.sending.size) return;
		backOnlineTimer = setTimeout(() => (backOnlineSince = undefined), BACK_ONLINE_MS);
	});
	$effect(() => () => clearTimeout(backOnlineTimer));
	/** The offline banner was put away: until the network goes again. */
	let offlineDismissed = $state(false);
	$effect(() => {
		// As soon as it's offline, whether the page shows or not: a tab in the background says it too.
		appIcon.offline = session.offline;
		if (!session.offlineShown) offlineDismissed = false;
	});
	$effect(() => () => {
		appIcon.offline = false;
	});
	/** Older messages load above those shown, reading back: a pill at the top of the timeline says so. */
	let olderShown = $state(false);
	/** The room or thread whose older messages the pill is for: switched away from, it doesn't linger over the next. */
	let olderFor = $state<string | undefined>();
	const older = new SettleFlag((on) => {
		olderShown = on;
		olderFor = on ? olderSource?.id : undefined;
	});
	$effect(() => older.set(Boolean(olderSource?.loadingOlder)));
	let olderLoading = $derived(olderShown && olderFor !== undefined && olderFor === olderSource?.id);
	$effect(() => () => older.dispose());
	/** Nothing held to show while the room's threads are listed: placeholders, so its messages and thread cards appear together. */
	let paneHeldBack = $derived(awaitingThreads && !activeThread && !session.activeRoomHeld);
	let messages = $derived(timelineMessages(paneRoom));
	// Kept item by item while each says the same (`steady`), so a change elsewhere redraws no row: not state, only what was last worked out.
	let lastTimeline: TimelineItem[] = [];
	// The gap and the server's end marked before `steady`, so a row they mark is kept as it was too.
	let timeline = $derived((lastTimeline = steady(lastTimeline, markServerEnd(collapseGap(buildRoomTimeline({
		messages, threads: activeThread ? [] : threads, renames: paneRoom?.renames, notices: paneRoom?.notices, memberships: paneRoom?.timeline.memberships
	}), gaps.in(paneRoom?.id)), paneRoom?.localLoaded ? paneRoom : undefined))));
	const NO_RECEIPTS: ReadonlyMap<string, Face[]> = new Map();
	// The receipts last shown, which `steadyReceipts` keeps what is unchanged from; not state, only a memo.
	let lastReceipts: ReadonlyMap<string, Face[]> = NO_RECEIPTS;
	let shownTimeline = $derived(viewport.reveal.hidden > 0 ? timeline.slice(Math.min(viewport.reveal.hidden, timeline.length)) : timeline);
	// Before they render (once the pane shows items, not its placeholders, as the timeline below decides), a pane's first
	// messages render newest first.
	viewport.watchArrival();
	/**
	 * Read receipts (`ext.settings.read_receipts`, private rooms only): the other members' faces under the newest message
	 * shown that each has read through, by `message_id`. Empty, and the same map, wherever there are none.
	 */
	let receipts = $derived.by(() => {
		// Read Receipts turned off here: others' aren't shown either.
		const placed = receiptsByMessage(shownTimeline, paneRoom?.private && receiptSettings.on ? paneRoom : undefined, session.you?.user_id);
		const next = placed.size ? new Map([...placed].map(([messageId, people]) => [messageId, people.map((person) => faceOf(person, false))])) : NO_RECEIPTS;
		return (lastReceipts = steadyReceipts(lastReceipts, next));
	});
	/** The pane is live: its room is listed, and no sign-in is under way. */
	let paneReady = $derived(Boolean(paneRoom && session.ready && !session.authBusy));
	/** `paneReady`, or a quiet reconnect from it: what shows stays as it was, and what's asked waits for the connection. */
	let paneSteady = $derived(Boolean(paneRoom && session.steady && !session.authBusy));
	/** Writing here: posting, replying, reacting, and editing threads. A guest who only reads can't. */
	let canCompose = $derived(paneReady && !session.readOnly);
	/** Not connected, and coming back as the same account: Send queues the message, to go once connected (`queueMessage`). */
	// `away` first: connected, it is all this reads, so the room changing doesn't ask again.
	let canQueue = $derived(session.away && Boolean(paneRoom) && !paneReady && !session.readOnly);
	/** Live typing (`/live`), loaded the first time it is used: see `startLive`. */
	let liveComposer = $state.raw<LiveComposer | undefined>();
	/** The same, read where typing reads it: not reactive, so that typing reads nothing of it until it loads. */
	let liveLoaded: LiveComposer | undefined;
	/** The open pane's draft is a live message. */
	let composingLive = $derived(liveComposer?.composing ?? false);
	/**
	 * Files dropped on the conversation or pasted outside the field attach to the open pane's draft, whatever the
	 * connection: staging is local, as typing is, and sending waits for it.
	 */
	let canAttach = $derived(session.activeRoomId !== undefined && !session.readOnly && session.capabilities['embed:upload'] && !selection.active && !composingLive && !(editingEvent && capsFor(editingEvent).textOnly));
	/** Files are being dragged over the conversation. */
	let dropping = $state(false);
	/** Files dropped on the conversation pane's `<main>`. */
	const dropFiles = fromAction(fileDrop, () => ({ enabled: canAttach, onfiles: stageFiles, onactive: (active: boolean) => (dropping = active) }));
	let people = $derived(peopleIn([...(activeThread ? timelineMessages(activeRoom) : []), ...messages], session.you, paneRoom?.members));
	/** Who isn't someone to mention or add: you, the system identities, guests. */
	const notMentionable = (user: Identity): boolean => directory.isMe(user.user_id) || isSystemId(user.user_id) || isGuest(user);
	/** No one, the same each time, so what follows from it doesn't rerun. */
	const NO_ONE_OUTSIDE: { id: string; role?: string }[] = [];
	const NO_NAMES: string[] = [];
	const NO_ROLES: readonly string[] = [];
	const NO_QUIET: ReadonlySet<string> = new Set();
	/** `outsideMentioned`'s last list, kept while its contents stay the same. */
	let lastOutside: { id: string; role?: string }[] = NO_ONE_OUTSIDE;
	/** Everyone else the session knows, whom the composer's picker offers after those in the pane, faded: read only once something is typed after an `@`. */
	/**
	 * The pane's member list and how many it has: apart from the room, a new object on every message, so what reads
	 * them reruns only as they change.
	 */
	let paneMembers = $derived(paneRoom?.members);
	let paneMemberCount = $derived(paneRoom?.memberCount);
	let outsiders = $derived(outsidersOf(directory.known(), paneMembers, paneMemberCount, notMentionable));
	/** Whose mentions `absentMentionsStyle` greys, for their chips' tooltips (`noteAbsentMention`): read on hover and focus. */
	let greyedMentions: ReadonlySet<string> = new Set();
	/**
	 * Whom the pane's messages mention who isn't a member, greyed in their text as the composer greys a draft's: now, not
	 * as it was when they were sent. A rule rather than a class on each chip, and a string, so it's drawn again only as
	 * it changes and no row draws again for it.
	 */
	let absentMentionsStyle = $derived.by(() => {
		const ids = absentInMessages(messages, knownMemberIds(paneMembers, paneMemberCount), (userId) => directory.person({ user_id: userId })?.user_id ?? userId).filter((userId) => !notMentionable(directory.person({ user_id: userId }) ?? { user_id: userId }));
		const last = greyedMentions;
		if (ids.length !== last.size || ids.some((userId) => !last.has(userId))) {
			greyedMentions = new Set(ids);
			// Chips already told why say so again, also under a pointer that hasn't moved: once the DOM is updated.
			// Here, as the set changes, rather than in an effect of its own, which each snapshot would check again.
			queueMicrotask(renoteGreyedMentions);
		}
		return absentMentionsCss(ids);
	});
	const greyedNote = (): string => (activeThread ? 'Not in this thread' : 'Not in this room');
	/** A greyed chip says why as the pointer or focus reaches it. */
	const noteGreyedMention = (event: Event): void => noteAbsentMention(event.target, greyedMentions, greyedNote());
	/** The chips `noteAbsentMention` has touched, as who is greyed changes. */
	function renoteGreyedMentions(): void {
		for (const chip of viewport.messageScroll?.querySelectorAll<HTMLElement>('.ap-msg-text .ap-mention[data-own-title]') ?? []) noteAbsentMention(chip, greyedMentions, greyedNote());
	}
	/**
	 * The timeline's own listener rather than `onpointerover`: Svelte hands a delegated event to each ancestor of what
	 * the pointer crossed, on every move between elements. A chip holds only its text, so it is the target itself.
	 */
	const greyedMentionTips: SvelteAttachment<HTMLElement> = (timeline) => {
		const over = (event: PointerEvent) => {
			// A chip told why before is set right also when no one is greyed now.
			const chip = event.target;
			if (chip instanceof HTMLElement && chip.dataset.userId && (greyedMentions.size || chip.dataset.ownTitle !== undefined)) noteGreyedMention(event);
		};
		timeline.addEventListener('pointerover', over);
		return () => timeline.removeEventListener('pointerover', over);
	};
	/**
	 * The line's checkbox, as changed for each pane's draft (by its room's or thread's ID): whether Send adds those it
	 * names first. Until changed, ticked, but in a private room, where adding someone may show them what was said before.
	 */
	let addMentionedChoices = $state.raw<Readonly<Record<string, boolean>>>({});
	let addMentioned = $derived((paneRoom && addMentionedChoices[paneRoom.id]) ?? !(paneRoom?.private || activeRoom?.private));
	/** You may add whom a draft mentions: you may add members here, and the server takes member changes. */
	/** The server takes member changes: a yes or no, so what reads it doesn't rerun on each snapshot. */
	let memberChangesOk = $derived(!session.snapshot.memberChangesUnsupported);
	const mayAddMentioned = (): boolean => canAddMembers && memberChangesOk;
	/**
	 * The roles the draft names outside code and links (`markdownRoles`), which renders it: only as the roles it names as
	 * written change (`drafts.roles`, a quick scan as it is typed), not on each key. Wrapping a role already written in
	 * code shows on the line once the roles named next change; Send checks again (`addMentionedFirst`).
	 */
	let draftRoles = $derived.by((): readonly string[] => {
		const written = drafts.roles;
		if (!written.length) return NO_ROLES;
		const rendered = untrack(() => {
			const action = composerAction(drafts.text, { command: session.capabilities.command, rooms: false });
			return markdownRoles('text' in action ? action.text : drafts.text);
		});
		const roles = written.filter((role) => rendered.includes(role));
		return roles.length ? roles : NO_ROLES;
	});
	/**
	 * Those the draft mentions who aren't in the pane, each with the role that names them if a role does: its chips'
	 * people, and the holders of a role (`@&role`) no one here holds, which would mention no one unless they're added.
	 * Only for a draft that goes as a message (a command says itself what it does with whom it names). Read only while
	 * the draft mentions someone or might name a role.
	 */
	let outsideMentioned = $derived.by((): { id: string; role?: string }[] => {
		if (!composerMentions.length && !draftRoles.length) return NO_ONE_OUTSIDE;
		const members = paneMembers;
		if (!members) return NO_ONE_OUTSIDE;
		const room = { members, memberCount: paneMemberCount };
		// Only a draft that starts with `/` may be a command: only then is its text read here, on each key.
		if (drafts.slashed && composerAction(drafts.text, { command: session.capabilities.command, rooms: false }).kind !== 'message') return NO_ONE_OUTSIDE;
		const skip = (userId: string) => notMentionable(directory.person({ user_id: userId }) ?? { user_id: userId });
		const roleOf = new Map<string, string>();
		if (draftRoles.length) {
			const memberIds = new Set(members.map((member) => member.user_id));
			const known = directory.known();
			for (const role of draftRoles) {
				for (const userId of unheldRoleHolders([role], known, memberIds, (id) => directory.isMe(id))) if (!roleOf.has(userId)) roleOf.set(userId, role);
			}
		}
		const ids = absentMentions([...composerMentions, ...roleOf.keys()], room, skip);
		if (!ids.length) return NO_ONE_OUTSIDE;
		const next = ids.map((id) => (roleOf.has(id) ? { id, role: roleOf.get(id) } : { id }));
		// The same as before (a member list relisted as it was, the directory updated): the same list, so nothing reruns.
		const last = lastOutside;
		if (last.length === next.length && last.every((entry, index) => entry.id === next[index].id && entry.role === next[index].role)) return last;
		lastOutside = next;
		return next;
	});
	/** Those of them the line names, to add: while you may, and but for a live message, which adds no one. */
	let mentionedOutside = $derived(outsideMentioned !== NO_ONE_OUTSIDE && mayAddMentioned() && !composingLive ? outsideMentioned : NO_ONE_OUTSIDE);
	/**
	 * The mentions that won't reach anyone as the draft would go, whose chips are greyed: those of whom isn't here, by
	 * `user_id` and by `&role`, unless Send is to add them.
	 */
	let quietMentions = $derived.by((): ReadonlySet<string> => {
		if (outsideMentioned === NO_ONE_OUTSIDE || (mentionedOutside !== NO_ONE_OUTSIDE && addMentioned)) return NO_QUIET;
		return new Set(outsideMentioned.flatMap(({ id, role }) => (role ? [id, `&${role}`] : [id])));
	});
	/** Send adding whom the line names, in the open pane. */
	let paneMentionAdding = $derived(mentionAdding && mentionAdding.roomId === paneRoom?.id ? mentionAdding : undefined);
	/** This pane's room has a message waiting for its link previews: Send spins. It reads the pane only while one waits. */
	let paneAwaitsPreviews = $derived(previewWaits.size > 0 && paneRoom !== undefined && previewWaits.has(paneRoom.id));
	/** The line's names: "Margaret Hamilton (moderator)" for one a role names. */
	let lineNames = $derived(paneMentionAdding ? paneMentionAdding.userIds.map((id) => directory.name({ user_id: id })) : mentionedOutside === NO_ONE_OUTSIDE ? NO_NAMES : mentionedOutside.map(({ id, role }) => (role ? `${directory.name({ user_id: id })} (${role})` : directory.name({ user_id: id }))));
	let roomSuggestions = $derived.by(() => {
		const rooms = new Map<string, { id: string; title: string }>();
		for (const room of [...(session.directory ?? []), ...Object.values(session.threadDirectory).flat(), ...session.rooms]) {
			rooms.set(room.id, { id: room.id, title: room.title });
		}
		return [...rooms.values()];
	});
	let typingNames = $derived(session.typing
		.filter((entry) => entry.room === paneRoom?.id && entry.from.user_id !== session.you?.user_id)
		.map((entry) => directory.label(entry.from)));
	// `server.agent` names the implementation, for debugging, not the server: its host and path are the label.
	/** What an archive's server says of it (`ext:archive`, ARCHIVE.md §4.1), while reading one. */
	let archive = $derived(serverArchive(session.server));
	let backendLabel = $derived(serverLabel(archive?.server ?? serverInput) || 'Apron');
	/** In place of the guest's read-only line, while reading an archive: whose it is, and from when. */
	let archiveNote = $derived.by(() => {
		if (!archive) return undefined;
		const saved = new Date(archive.exportedAt ?? '');
		const when = Number.isNaN(saved.getTime()) ? '' : `, saved ${saved.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
		return `An export from ${serverLabel(archive.server ?? '') || 'an Apron server'}${when}. It’s read-only.`;
	});
	/** How the connected server shows itself (§3.1): its title and avatar, never what it is known by (§1). */
	let currentLook = $derived(client && session.server ? serverLook(session.server, client.url) : {});
	/**
	 * The tab's title: the unread count, then the thread, room and server the window shows; none of them while choosing
	 * a server or while open in another window, and no room on a server without rooms (capability `rooms`) while it
	 * shows only its one room: once messages bring others, the room tells the tabs apart.
	 */
	let pageTitle = $derived(tabTitle(unreadAlerting, presence.titleFlash, elsewhere || connectOpen ? {} : {
		server: currentLook.title ?? backendLabel,
		room: activeRoom && (!session.server || session.canManageRooms || session.rooms.length > 1) ? tabRoom(activeRoom) : undefined,
		thread: threadRoom?.title
	}));
	// A recent server keeps how its latest `server` frame shows it, for the connect screen while it isn't connected.
	$effect(() => {
		const url = client?.url;
		const live = session.snapshot.server;
		if (previewMode || !url || !live) return;
		const look = serverLook(live, url);
		untrack(() => (recentServers = refreshRecentServer(recentServers, url, look)));
	});
	// A thread kept through a reconnect counts what it had while it catches up, rather than the count going and coming back.
	let threadReplyCount = $derived(threadRoom?.loaded || threadRoom?.resumed ? messages.length : undefined);
	/** The conversation shows: not behind the phone's rooms list, where only a faded sliver of it peeks out. */
	let paneShown = $derived(!(narrow && mobilePane === 'rooms'));
	/** You are reading the open pane's latest message: it shows, and the viewport says you are (`readingLatest`). */
	let readingLatest = $derived(paneShown && viewport.readingLatest);
	/** The pane's messages this viewer may pick, in order: what shift-click ranges run along. */
	let selectableOrder = $derived(messages.filter(canSelect).map((event) => event.message_id));
	/** Picked messages move with `message` requests (capability `edit`), which a reader who may not write makes none of. */
	// Moving asks the server, and can't wait in the queue: only connected (Copy works whatever the connection).
	let canMoveSelection = $derived(session.canEdit && !session.readOnly && canCompose);
	/** New threads hang off a top-level room; this client keeps threads one level deep. */
	let canStartThreads = $derived(session.canManageRooms && !session.readOnly && Boolean(activeRoom) && activeRoom?.parentRoomId === undefined);
	/** Editing the open room's or thread's title and description (capability `rooms`); the server decides who may. */
	let canEditPane = $derived(session.canManageRooms && !session.readOnly && Boolean(activeThread ? activeThreadEntry : activeRoom));
	// The edit target last worked out, which `editTarget` keeps while it says the same; not state, only a memo.
	let lastEditTarget: EditedRoom | undefined;
	/** What the Edit form edits: the open thread, else the room; its title as written (`editableTitle`), so saving sends back every character. */
	let editTarget = $derived.by(() => {
		const next: EditedRoom | undefined = activeThread
			? (activeThreadEntry ? { id: activeThreadEntry.id, title: editableTitle(session.room(activeThreadEntry.id) ?? activeThreadEntry), description: activeThreadEntry.description } : undefined)
			: (activeRoom ? { id: activeRoom.id, title: editableTitle(activeRoom), description: activeRoom.description } : undefined);
		const last = lastEditTarget;
		// Kept while it says the same, so what reads it isn't worked out again as each snapshot comes (perf budget).
		return (lastEditTarget = last && next && last.id === next.id && last.title === next.title && last.description === next.description ? last : next);
	});
	/** Room and thread descriptions put away with their ×, on this device. */
	let hiddenDescriptions = $state(loadHiddenDescriptions());
	/** Whether the open room's or thread's description is put away: the header's Description brings it back. */
	let descriptionPutAway = $derived(Boolean(editTarget?.description && descriptionHidden(hiddenDescriptions, draftKey(editTarget.id))));
	/** It was put away, and someone has edited it since: Description is drawn blue until it's brought back. */
	let descriptionEdited = $derived(Boolean(descriptionPutAway && editTarget?.description && descriptionUpdated(hiddenDescriptions, draftKey(editTarget.id), editTarget.description)));
	/**
	 * Your own edit of a description you put away isn't news to you: it stays put away, recorded as it now reads, Description
	 * left grey. Called once the save is answered, by which time its `room_update` (the text as the server kept it) has come.
	 */
	function acknowledgeDescription(roomId: string): void {
		const key = draftKey(roomId);
		const description = editTarget?.id === roomId ? editTarget.description : session.room(roomId)?.description;
		if (description && descriptionHidden(hiddenDescriptions, key)) hiddenDescriptions = hideDescription(hiddenDescriptions, key, description);
	}
	/** The open pane's description, its first lines under the header until its × puts it away. */
	let pinnedDescription = $derived(editTarget?.description && !descriptionPutAway ? { id: editTarget.id, description: editTarget.description } : undefined);
	/**
	 * The open room's or thread's `room_id`, from what the page chose: what follows the edit reads this, not `editTarget`
	 * (worked out again with each snapshot, each key typed, if kept while it reads the same), so it isn't asked again as
	 * messages come and go (perf budget).
	 */
	let editTargetId = $derived(activeThread ?? selectedRoomId);
	/** The open pane's description shows over it (DescriptionSheet), and whether it is being edited. */
	let sheetShown = $derived(editTargetId !== undefined && roomEdit.shown?.id === editTargetId);
	let editingDescription = $derived(sheetShown && Boolean(roomEdit.shown?.editing));
	/** An edit of the open room's or thread's title and description is kept as a draft, not saved yet. */
	let descriptionDrafted = $derived(editTargetId !== undefined && roomEdit.drafted(editTargetId));
	/** The open room's or thread's record is known (it may come after its id, as a thread not joined does). */
	let editTargetKnown = $derived(editTarget !== undefined);
	// What an earlier visit kept of the open pane's edit shows as a draft before Edit takes it up, once whose it is is known.
	$effect(() => {
		if (editTargetId !== undefined && editTargetKnown && session.ready) untrack(() => editTarget && roomEdit.recall(editTarget));
	});
	/** Back shuts the description, as it does a viewer; shut another way, it goes Back off the entry it pushed. */
	const leaveDescription = backCloses('description', () => Boolean(roomEdit.shown), () => closeDescription());
	$effect(() => {
		if (!roomEdit.shown) untrack(leaveDescription);
	});

	/** The description was opened by the pointer, not the keyboard (whose click has `detail` 0): it takes focus unringed. */
	let descriptionByPointer = $state(false);
	/**
	 * The room or thread whose first lines under the header are cut off, as they measure it (`room_id`): its whole has more
	 * to it, so Show less folds it back into them, and read whole, they retire. Not cut off, they showed it all: no Show
	 * less (unless they're put away), and they stay as they were.
	 */
	let descriptionCut = $state<string | undefined>();
	function clipDescription(id: string, cut: boolean): void {
		if (cut) descriptionCut = id;
		else if (descriptionCut === id) descriptionCut = undefined;
		// Back from the keyboard into first lines that came back just now: Read all comes once they're measured cut off.
		const from = refocusFrom;
		refocusFrom = undefined;
		if (cut && from) void tick().then(() => document.activeElement === from && focusDescription());
	}
	/** Shows the description over the pane, to read; put away and edited since, it is news no more. */
	function openDescription(event?: MouseEvent): void {
		const target = editTarget;
		if (!target) return;
		descriptionByPointer = event?.detail !== 0;
		roomEdit.open(target);
		if (target.description && descriptionPutAway) hiddenDescriptions = hideDescription(hiddenDescriptions, draftKey(target.id), target.description);
	}
	/** Edits the open room's or thread's title and description over its pane, from its draft where one is kept. */
	function editDescription(): void {
		if (!editTarget || !canEditPane) return;
		descriptionByPointer = false;
		roomEdit.start(editTarget);
	}
	/**
	 * Shuts the description; being edited, once discarding a draft is agreed. Returns whether it shut. Read whole, and cut off
	 * in its first lines under the header, they have done their work: they retire to the header's line and Description,
	 * as × puts them away.
	 */
	function closeDescription(event?: MouseEvent): boolean {
		// Only the room or thread it shows: the pane may have moved on already (another room opened over it, `leave`).
		const shown = roomEdit.shown;
		if (!shown) return true;
		const target = editTarget?.id === shown.id ? editTarget : undefined;
		if (!roomEdit.close(target, Boolean(activeThread))) return false;
		if (target?.description && target.id === pinnedDescription?.id && descriptionShowsCut) hiddenDescriptions = hideDescription(hiddenDescriptions, draftKey(target.id), target.description);
		if (event?.detail === 0) refocusDescription();
		return true;
	}
	/**
	 * Shut from the keyboard (Escape, or ×, Show less or Cancel pressed with Enter), the keyboard goes back to what opens
	 * the description again, as a dialog's goes back to what opened it: its first lines' Read all, or their pencil where
	 * they show it all (or their × where there's no pencil), or the header's Description. First lines that come back with
	 * it (Show less once they were put away) are measured after they're drawn: focus goes to what they have, and on to
	 * Read all once they're found cut off (`refocusFrom`). Shut by the pointer, focus stays put, so no ring is drawn
	 * where nobody is typing.
	 */
	function refocusDescription(): void {
		void tick().then(() => {
			const first = focusDescription();
			if (!first?.closest('.ap-description') || first.matches('.ap-description-more')) return;
			// Measured as their first frame is laid out: past the next, there's no Read all coming.
			refocusFrom = first;
			requestAnimationFrame(() => requestAnimationFrame(() => {
				if (refocusFrom === first) refocusFrom = undefined;
			}));
		});
	}
	/** The control focus went to in first lines just back, until they're measured: Read all takes over if they're cut off. */
	let refocusFrom: HTMLElement | undefined;
	/** Focuses what opens the description again, as `refocusDescription` lists; returns it. */
	function focusDescription(): HTMLElement | undefined {
		const pane = document.querySelector('.ap-shell-main');
		const control = pane?.querySelector<HTMLElement>('.ap-description :is(.ap-description-more, .ap-description-edit:not(:disabled), .ap-description-close)') ?? pane?.querySelector<HTMLElement>('.ap-roomhead-show');
		control?.focus();
		return control ?? undefined;
	}
	/** Read, folds the description back into its first lines under the header, there again as when it was new. */
	function foldDescription(event?: MouseEvent): void {
		const shown = roomEdit.shown;
		if (!shown || shown.editing) return;
		roomEdit.close(undefined, Boolean(activeThread));
		if (editTarget?.id === shown.id) hiddenDescriptions = showDescription(hiddenDescriptions, draftKey(shown.id));
		if (event?.detail === 0) refocusDescription();
	}
	/** Back from editing to reading, once discarding a draft is agreed. */
	function cancelDescriptionEdit(): void {
		if (editTarget) roomEdit.cancel(editTarget, Boolean(activeThread));
	}
	/** Escape over the description: a step back, from editing to reading, from reading to shut. */
	function descriptionEscape(): void {
		if (editingDescription) cancelDescriptionEdit();
		else if (closeDescription()) refocusDescription();
	}
	/** The title as typed in the header. */
	function editDescriptionTitle(title: string): void {
		if (editTarget) roomEdit.setTitle(editTarget.id, title);
	}
	/** Saves the edit (`room_set`): your own new description isn't news to you. */
	async function saveDescription(): Promise<void> {
		const target = editTarget;
		const chat = client;
		if (!target || !chat || !canCompose || !session.canManageRooms) return;
		const patch = await roomEdit.save(target, Boolean(activeThread), (change) => chat.updateRoom(target.id, change).promise);
		if (patch && 'description' in patch) acknowledgeDescription(target.id);
	}
	/**
	 * The pinned description makes way, for now (not put away), while the composer needs its room: as the full panel, whose
	 * timeline keeps its few lines and its foot in view, or past one line in a short window (a phone's, its keyboard up).
	 * Whether it is past one line is asked only in a short window, as it is asked again with every key. With no composer
	 * (a selection, a read-only pane), it stays.
	 */
	let descriptionMakesWay = $derived.by(() => {
		const box = editor ?? composer;
		return Boolean(box?.isExpanded() || (appHeight < SHORT_PANE_PX && box?.isGrown()));
	});
	/**
	 * The open pane's first lines show and are cut off. Only while they show: gone (put away, or making way for the
	 * composer), they're measured no more, and what they last said is no guide; back, they're measured again at once.
	 */
	let descriptionShowsCut = $derived(Boolean(pinnedDescription && !descriptionMakesWay && descriptionCut === pinnedDescription.id));
	/** Adding and removing other members of the open pane's room (§4.2.2), until the server says it can't. */
	let canChangeMembers = $derived(session.canManageRooms && !session.readOnly && paneSteady);
	/**
	 * Adding others to the open pane's room: anywhere with `add_members` (`ext:permissions`), or on a server without
	 * that extension, where the server answers `denied` if it won't; else only to a private room you are a member of
	 * (§4.2.4), whose members add people to it.
	 */
	let canAddMembers = $derived(canChangeMembers && (yourPermissions(session.server, session.you).add_members || Boolean(paneRoom?.private && paneRoom.joined)));
	/**
	 * A room or thread by `room_id` as this page knows it, shown or only listed: whether it is private, and its parent,
	 * for where a move may go (`$lib/ui/move-targets`).
	 */
	function placedRoom(id: string): { id: string; parentRoomId?: string; private?: boolean } | undefined {
		const shown = session.room(id);
		if (shown) return shown;
		const record = client?.roomRecord(id);
		return record ? { id, ...(typeof record.parent_room_id === 'string' ? { parentRoomId: record.parent_room_id } : {}), ...(record.private === true ? { private: true } : {}) } : undefined;
	}
	/**
	 * Move thread to… for the open thread (§4.2.4): a public thread of a public room, where `move_rooms` lets you
	 * (`ext:permissions`; without the extension the server decides), offered whenever Leave is: the server changes rooms and
	 * the session isn’t read-only. A move asked while the pane catches up is the server’s to refuse. Asked only while
	 * the header's ⋯ menu is open (its `canMove`), not again with each change to the thread, its room or the session.
	 */
	const canMovePaneThread = (): boolean => canMoveThread(activeThread ? threadRoom : undefined, placedRoom, yourPermissions(session.server, session.you), session.canManageRooms && !session.readOnly);
	/**
	 * Starting a private conversation (§4.2.4): the + beside Private and a profile card's Message, for an account
	 * signed in (not a guest) on a server that creates rooms (capability `rooms`).
	 */
	let canStartPrivate = $derived(session.canManageRooms && session.steady && !session.readOnly && session.passkeySession);
	/** The NewPrivateDialog, from the + beside Private. */
	let newPrivateOpen = $state(false);
	/** Notices the private rooms someone else added you to, as they arrive. */
	const arrivals = new ArrivalWatch();
	/** Whose added rooms, and the sidebar's folded rooms, are kept: each account on each server. */
	let addedAccount = $derived(notifyAccount(serverUrl, session.you?.user_id));
	/**
	 * Whose drafts on `server` are (`notifyAccount`), for `DraftKeeper`: the account its session is signed in as, or
	 * its guests'; until the session is, the account saved on this device for it, where that is noted, else its guests'
	 * where none is saved. Undefined: not known yet.
	 */
	function draftOwner(server: string): string | undefined {
		if (!client) return undefined;
		if (client.url === server && session.ready) return notifyAccount(server, session.passkeySession ? session.you?.user_id : undefined);
		if (!client.keptSessionFor(server)) return notifyAccount(server, undefined);
		const userId = loadKeptSessionUser(server);
		return userId === undefined ? undefined : notifyAccount(server, userId);
	}
	// Signed in: the drafts this page holds for the server are this account's (or its guests'). A guest's become the
	// account's it signs in as; another account's go. What waited to know whose it is is read now. An account (not a
	// guest) is noted as the one last signed in to the server here.
	$effect(() => {
		const chat = client;
		if (!chat || !session.ready) return;
		const account = session.passkeySession ? session.you?.user_id : undefined;
		const owner = notifyAccount(chat.url, account);
		untrack(() => {
			// For the server's passkey page next time (`login_hint`, a hint, not in the protocol); a guest's `user_id`
			// lasts one connection. Not while local history isn't kept: nothing would ever forget it.
			if (account && historySettings.retention !== 'off') saveLastAccount(chat.url, account);
			const here = (key: string) => draftServer(key) === chat.url;
			const claim = draftKeeper.claim(chat.url, owner);
			if (claim === 'dropped') {
				drafts.forgetWhere(here);
				roomEdit.forgetWhere(here);
			}
			// A guest's edits become the account's: written again as its, as the composer's are (`recallWhere`).
			if (claim === 'carried') roomEdit.keepWhere(here);
			drafts.recallWhere(here, claim !== 'same');
		});
	});
	/** The server's commands (`ext:command_list`): the composer's offer of them, and the command reference. */
	const commands = new Commands({
		// A room it names: none on a server without rooms until a message there gives its one room's ID (§3.4).
		context: () => ({ replying: drafts.reply !== undefined, attaching: drafts.files.length > 0, room: paneRoom !== undefined && paneRoom.id !== DEFAULT_ROOM_ID }),
		caps: () => ({ rooms: session.canManageRooms, members: memberChangesOk, append: session.capabilities['embed:append'] }),
		loadReference: () => commandReference.load(),
		put: (name) => void leaveEdit().then((left) => left && composer?.putCommand(name)),
		focus: () => (editor ?? composer)?.focus(),
		error: (cause, fallback) => feedback.error(cause, fallback)
	});
	/** The order of the sidebar's top-level rooms, kept on this device for the account. */
	const roomOrder = new RoomOrder();
	$effect(() => roomOrder.load(addedAccount));
	/** The private rooms someone else added you to whose "You were added" banner still shows, kept on this device. */
	let addedRooms = $state<string[]>([]);
	$effect(() => {
		addedRooms = loadAddedRooms(addedAccount);
	});
	// A room you're no longer in has no banner to show.
	$effect(() => {
		if (!snapshot.roomsListed) return;
		const joined = new Set(snapshot.rooms.filter((room) => room.joined).map((room) => room.id));
		untrack(() => {
			if (addedRooms.some((id) => !joined.has(id))) keepAdded(addedRooms.filter((id) => joined.has(id)));
		});
	});
	/** The open room is private, and someone else added you to it: its banner shows under the header. */
	let addedHere = $derived(Boolean(activeRoom && !activeThread && activeRoom.private && activeRoom.parentRoomId === undefined && addedRooms.includes(activeRoom.id)));
	/** Muting one room (§4.5 `mute` with its `room_id`) takes capability `status` and an account. */
	let canMuteRoom = $derived(Boolean(session.capabilities.status && session.passkeySession));
	/** Muting or unmuting from the banner, and why it didn't: the open room's, until another opens. */
	const addedTask = new Task<'saving', string>();
	$effect(() => {
		void activeRoom?.id;
		addedTask.reset();
	});
	/** What heads the open pane once all of its history is on screen (`historyHead`): its start, or where it ends. */
	let paneHead = $derived.by(() => {
		const keeper = sessionKeeper();
		return paneRoom && viewport.reveal.hidden === 0 ? historyHead(paneRoom, keeper ? keeper.retentionCutoff() : null) : undefined;
	});

	/**
	 * The start of the open private room, once its history reaches back to it and all of it is on screen (`paneHead`):
	 * who it's with, and what private means, at the head of the timeline.
	 */
	let privateIntro = $derived.by(() => {
		const room = activeThread ? undefined : activeRoom;
		if (!room?.private || room.parentRoomId !== undefined || paneHead !== 'start') return undefined;
		const others = othersIn(room, session.you?.user_id);
		const one = room.namedForMembers && others.length === 1 ? directory.person(others[0]) : undefined;
		const bio = one && keepsBio(session.server) ? directory.bio(one)?.split('\n')[0] : undefined;
		const count = Math.max(room.memberCount ?? 0, room.members?.length ?? 0);
		const detail = one ? `@${one.user_id}${bio ? ` · ${bio}` : ''}` : count ? `${count} ${count === 1 ? 'member' : 'members'}` : undefined;
		return { name: room.title, faces: roomFaces(room, session.you), detail };
	});

	/** The line at the head of the open pane where its history ends, once it is all on screen (`paneHead`). */
	let historyEndLine = $derived(paneHead === 'start' ? undefined : paneHead);

	$effect(() => {
		const roomId = activeRoom?.id;
		if (roomId !== undefined && selectedRoomId !== roomId) setDestination(roomId, undefined);
	});

	// Back and Forward move between the destinations setDestination recorded, and in and out of the phone's rooms list.
	$effect(() => {
		const { room, thread, rooms } = page.state;
		untrack(() => {
			if (room !== undefined) revisit(room, thread);
			mobilePane = rooms ? 'rooms' : 'main';
		});
	});

	// What arrives alerts: mentions you'd hear chime and flash the tab, the first offers notifications (until
	// they're chosen on this device), and while you're away they notify. Never from a held view (`arrivalAlerts`).
	$effect(() => {
		const alerts = arrivalAlerts(
			{ held: session.showingHeld, rooms: session.rooms, you: session.you, pane: paneRoom?.id, latestVisible: viewport.latestVisible && paneShown, readThrough: syncsReads ? (room) => readPositions.through(room, session.you) : () => undefined },
			{ mentions, messages: incomingMessages },
			{
				offerable: untrack(() => !notifyOffer && !installOffer && offersNotifications({ chosen: notificationsChoiceMade, active: notificationsActive, permission: notificationState, silenced })),
				active: notificationsActive, away: presence.away, silenced, scopes: notifyScopes
			}
		);
		untrack(() => {
			if (alerts.audible) audibleMentions += alerts.audible;
			if (alerts.offer) notifyOffer = alerts.offer;
			for (const { event, mention } of alerts.notify) void notifyMessage(event, mention);
		});
	});

	// Your read cursors as the server reports them, and your own newest messages, move your read positions.
	$effect(() => {
		if (session.showingHeld) return;
		readPositions.observe(session.rooms, session.you);
	});

	$effect(() => {
		if (session.showingHeld) return;
		const me = session.you;
		unread.observe(session.rooms, me, paneRoom?.id, readingLatest && presence.visible, (room) => readPositions.through(room, me), syncsReads);
	});

	// On a phone, a while after the session is up, offer to add Apron to the Home Screen: once, until answered. Not
	// while reading an archive, whose answer wouldn't be kept, nor where Chrome says Apron is installed already.
	$effect(() => {
		if (!session.ready || archive || installOfferDue || untrack(() => installAnswered || !installHow)) return;
		let current = true;
		const due = setTimeout(() => {
			void installedAlready().then((installed) => {
				if (!current) return;
				if (installed) installAnswered = true;
				else installOfferDue = true;
			});
		}, INSTALL_OFFER_AFTER_MS);
		return () => {
			current = false;
			clearTimeout(due);
		};
	});

	// Signed in to an installed app where push works: offer notifications now, not at the first mention or reply.
	$effect(() => {
		if (!session.ready || notifyOffer || previewMode) return;
		if (offersAtSignIn({ installed: runsInstalled, push: webPushAvailable && Boolean(webPushServerKey), chosen: notificationsChoiceMade, active: notificationsActive, permission: notificationState, silenced })) notifyOffer = {};
	});

	// The account's `push_id`, made and kept in storage the first time: here, not in a derivation.
	$effect(() => {
		const account = pushAccount;
		untrack(() => pushSettings.follow(account));
	});

	// While push is on for this account (§4.9), keep this browser subscribed with the server's
	// key, which the client registers on each connection.
	$effect(() => {
		const chat = client;
		const key = webPushServerKey;
		const userId = session.you?.user_id;
		const triggers = webPushTriggers;
		if (!chat || !key || !userId || !webPushActive || webPushHeldBy || !session.ready) return;
		// A new choice of scopes registers again at once: the same `url`, new params.
		untrack(() => void pushSettings.enable(chat, key, userId, triggers, () => session.you?.user_id === userId && webPushActive));
	});

	// Turned off, here or in another tab, or for another account now, or the subscription moved to
	// another server: this one isn't registered, and the browser's endpoint is unregistered after
	// each `auth`, in case an earlier unregister was missed. Not before the account is known: a
	// page load would unregister, then register again once signed in.
	$effect(() => {
		const chat = client;
		if (!chat || previewMode || !keepsPushOff(pushAccount, webPushActive, webPushHeldBy)) return;
		untrack(() => void pushSettings.keepOff(chat));
	});

	// While Apron is in view, the app badge shows its own unread count (in muted rooms, only mentions); away, pushes' `unread` sets it.
	$effect(() => {
		const total = unreadAlerting;
		if (presence.visible && !previewMode) untrack(() => void setAppBadge(navigator, total));
	});

	// A pushed room still waiting after a while (its account never came, its rooms never listed) goes.
	$effect(() => {
		const pending = pushRoom;
		if (!pending) return;
		const timer = setTimeout(() => {
			if (pushRoom === pending) pushRoom = undefined;
		}, PUSH_ROOM_WAIT_MS);
		return () => clearTimeout(timer);
	});

	// A pushed room opens once it is listed, a thread under its room, if it was pushed for this
	// account; once the rooms are listed without it, it goes.
	$effect(() => {
		const pending = pushRoom;
		if (!pending) return;
		const route = pushRoute(pending, accountPushId);
		if (route === 'wait') return;
		if (route === 'ignore') {
			pushRoom = undefined;
			return;
		}
		if (!session.ready) return;
		const room = session.rooms.find((candidate) => candidate.id === pending.roomId);
		if (!room) {
			if (session.snapshot.roomsListed) pushRoom = undefined;
			return;
		}
		pushRoom = undefined;
		untrack(() => openAtMessage(room.parentRoomId ?? room.id, room.parentRoomId ? room.id : undefined, pending.messageId));
	});

	// A linked destination waits a while for the listings it needs once its server has listed its rooms, then goes.
	// Connecting and signing in don't count, nor does a drop on the way: a reload while the server is slow to answer
	// keeps the page's place rather than saying the room isn't there.
	$effect(() => {
		const pending = linked;
		if (!pending || serverUrl !== pending.server || !session.ready || !session.roomsListed) return;
		const timer = setTimeout(() => {
			if (linked === pending) abandonLink(activeRoom?.id !== pending.room ? 'room' : 'thread');
		}, PUSH_ROOM_WAIT_MS);
		return () => clearTimeout(timer);
	});

	// A linked destination opens once its server's rooms are listed, step by step as each listing arrives; one on
	// a server offered on the connect screen waits there, and goes if the viewer stays where they are.
	$effect(() => {
		const pending = linked;
		if (!pending || !serverUrl) return;
		if (serverUrl !== pending.server) {
			if (!connectOpen) linked = undefined;
			return;
		}
		if (!session.ready || !session.snapshot.roomsListed) return;
		void [session.rooms, session.directory, session.threadDirectory[pending.room], activeRoom?.id, activeThread];
		untrack(() => openLinked(pending));
	});

	// Nobody has used this page for a while (§4.5 `idle`): the server may push instead.
	// The client keeps it across connections and reports it on each.
	$effect(() => {
		const idle = presence.idle;
		if (client) untrack(() => client?.setIdle(idle, presence.inputAt));
	});

	$effect(() => {
		const arrived = audibleMentions;
		// Paused (§4.5 `mute`) or do not disturb: no client notifications, so no chime or title flash
		// either, and the mentions that arrive meanwhile don't alert once it ends.
		const quiet = silenced;
		// A notification chimes instead; `notifyMessage` chimes if it couldn't show one.
		const playSound = !notificationsActive;
		untrack(() => presence.noteMentions(arrived, playSound, quiet));
	});

	// The New divider is placed once per visit, from your read position, and the pane opens at it.
	viewport.watchDivider();

	// Back in view, the latest row is measured again, before reading it marks anything read: before the read below, in this order.
	viewport.watchReturn();

	// Reading the latest message advances your read position, and your read cursor (capability `activity`),
	// which the server syncs to your other devices.
	// Only from a live, visible, loaded pane at its latest message, once it has opened at its divider (`readAction`).
	// Before the page draws (`$effect.pre`): a message that arrives while you read the latest is marked read, and the
	// client's snapshot of that comes, before the timeline and sidebar work out the message's own. They then work out
	// the two together once, where after drawing each row and room was worked out again for the read.
	$effect.pre(() => {
		const action = readAction(
			{ server: client?.url, room: paneRoom, last: messages[messages.length - 1]?.message_id, ready: session.ready, local: session.readingLocally, readingLatest, visible: presence.visible, away: presence.away },
			untrack(() => ({ pushId: accountPushId, closedThrough }))
		);
		if (!action) return;
		untrack(() => {
			// Kept before the cursor moves: it is what this page read, not a read elsewhere.
			if (accountPushId) readFurthest(elsewhereFor(accountPushId).own, action.room, action.message);
			readPositions.read(action.room, action.message);
			client?.markRead(action.room, action.message);
			// What you just read here no longer needs its notifications on this device.
			if (!action.close) return;
			closedThrough = action.close.key;
			void closeReadNotifications(action.close.target, action.message);
		});
	});

	// A room read on another device closes its notifications here too, up to where you read it, once this page
	// learns of it: at once while it is open, else as it lists your rooms again (`readElsewhere`). Pushed ones only:
	// they are what stays on a device, and on Android what the app icon's badge counts.
	$effect(() => {
		const pushId = accountPushId;
		const rooms = session.snapshot.rooms;
		if (!pushId || previewMode || !session.ready) return;
		untrack(() => {
			const reads = elsewhereFor(pushId);
			for (const { room, message } of readElsewhere(rooms, reads.own, reads.closed)) {
				reads.closed.set(room, message);
				void closeReadNotifications({ group: notificationGroup(pushId, room) }, message);
			}
		});
	});

	// Members for the mention picker come with each joined room's listing and stay current by
	// memberships (§4.2.2); a pane without them (a thread read without joining) lists its room
	// with `room_list` and `room_id` (capability `rooms`).
	$effect(() => {
		const room = paneRoom;
		if (!client || !room || !session.ready || !session.canManageRooms || room.members !== undefined) return;
		untrack(() => listMembers(MEMBERS_RETRY_MS));
	});

	// A room joined from the directory, or created from the sidebar, opens once its `room_update` has arrived.
	$effect(() => {
		const joined = pendingJoin;
		const room = joined ? session.rooms.find((candidate) => candidate.id === joined.room) : undefined;
		if (!joined || !room) return;
		pendingJoin = undefined;
		// A server that doesn't keep private rooms may create an ordinary one anyway: say so, and don't open it to post in.
		const step = createdRoom(room, joined.private);
		if ('refuse' in step) {
			untrack(() => feedback.error(step.refuse));
			return;
		}
		untrack(() => {
			if (room.parentRoomId !== undefined && session.rooms.some((candidate) => candidate.id === room.parentRoomId)) openDestination(room.parentRoomId, room.id);
			else chooseRoom(room);
		});
	});

	// A server without guests (and no kept session to resume) can only be used signed in, and so can a
	// session held until its user signs in again with nothing on screen yet: the connect screen, with the
	// server's welcome (§3.2), opens once by itself, rather than leaving an empty app and an error.
	// Not while a sign-in link waits for its answer or is being used: that is a sign-in already.
	let promptedSignIn = false;
	$effect(() => {
		const server = snapshot.server;
		if (previewMode || promptedSignIn || connectOpen || links.asked || links.busy || links.addition || links.returned || snapshot.authBusy || !server || snapshot.authenticated || snapshot.status !== 'connected') return;
		const needed = snapshot.signInNeeded && session.rooms.length === 0 ? snapshot.signInNeeded : undefined;
		if (!needed && (server.auth.includes('guest') || server.signup?.includes('guest') || !snapshot.error)) return;
		promptedSignIn = true;
		untrack(() => openConnect(needed ? { scheme: needed } : { signIn: true }));
	});

	/** The banner's Sign in for a held session: the sign-in screen where it needs one, else a reconnect. */
	function signInAgain(): void {
		if (!client) return;
		if (snapshot.signInNeeded) openConnect({ scheme: snapshot.signInNeeded });
		else session.retryNow(client);
	}

	// Leaving a pane ends its selection in setDestination; losing the capability ends it here.
	$effect(() => {
		if (!session.canEdit) selection.leave();
	});

	// A thread this viewer just created opens once its `room_update` has arrived.
	$effect(() => {
		const pending = pendingOpen;
		if (!pending) return;
		const step = createdThread(pending, session.rooms);
		if (step === 'wait') return;
		pendingOpen = undefined;
		// A thread of a private room is private too (§4.2.4); one the server made visible isn't opened to reply in.
		if (step !== 'open') {
			untrack(() => {
				// Not sent there: it waits, unsent, in the room's composer.
				const after = pending.first && drafts.add(draftKey(pending.room), pending.first.text, pending.replyTo);
				feedback.error(!pending.first ? step.refuse : `${step.refuse} Your reply is in the message box below, unsent${after ? ', after what you’d already written there' : ''}.`);
			});
			return;
		}
		untrack(() => {
			openDestination(pending.room, pending.thread);
			if (pending.first) {
				// Sent from the thread's composer, as if written there: who it mentions is added or asked about first.
				drafts.add(draftKey(pending.thread), pending.first.text, pending.replyTo);
				composerMentions = pending.first.mentions;
				sendMessage();
			} else if (pending.replyTo !== undefined && !drafts.reply) drafts.setReply(pending.replyTo);
		});
	});

	// A thread's or a room's first page may not fill the pane: older pages load until it does.
	viewport.watchFill();

	// Threads don't recover with their parent, nor does a room read without joining it: the open one loads its own
	// history, again after a reconnect, which lists it afresh.
	$effect(() => {
		const room = activeThread ? threadRoom : olderSource?.joined === false ? olderSource : undefined;
		// A held copy (from before a reconnect or a reload) isn't the live thread: that one loads once it's listed.
		if (!client || !room || !session.ready || session.showingHeld || room.loaded || room.loading || room.recoveryError) return;
		untrack(() => loadThread(room.id));
	});

	// The message being edited went (deleted, or not to be found once its pane has loaded): what the edit changed goes to
	// the draft, after anything typed there, rather than being lost.
	$effect(() => {
		if (editingId && (editingEvent?.deleted || (!editingEvent && paneRoom?.loaded))) untrack(editGone);
	});

	// At the latest while pinned there, anchored at the pane's bottom edge, and watching whether the latest shows.
	viewport.watchLatest();

	onMount(() => trackKeyboard((height) => (appHeight = height)));

	onMount(() => {
		passkeyUnavailable = passkeySupportError();
		sidebar.load();
		memberList.load();
		requestAnimationFrame(() => requestAnimationFrame(() => (slidesReady = true)));
		const memberListMedia = window.matchMedia(`(min-width: ${WIDE_MIN}px)`);
		const memberListMediaChange = ({ matches }: { matches: boolean }) => {
			memberListWide = matches;
			memberListOverlay = false;
		};
		memberListMediaChange(memberListMedia);
		memberListMedia.addEventListener('change', memberListMediaChange);
		const narrowMedia = window.matchMedia(`(max-width: ${NARROW_MAX - 1}px)`);
		const narrowMediaChange = ({ matches }: { matches: boolean }) => (narrow = matches);
		narrowMediaChange(narrowMedia);
		layoutKnown = true;
		const stopFirstScreen = watchFirstScreen();
		narrowMedia.addEventListener('change', narrowMediaChange);
		// Taken, and scrubbed from the address bar, before anything else can read or keep the URL.
		const signInLink = previewMode ? undefined : takeSignInLink(window.location, scrubUrl, findProposal);
		// A server's sign-in page that this tab left the app for sent it back (`/signed-in/` brought the answer here):
		// what finishes it loads only then.
		const returning = !previewMode && returnedWaiting() ? import('$lib/ui/sign-in-page') : undefined;
		// A link pasted into this tab later is a same-document fragment change: take (and scrub) it too.
		const hashChanged = (event: HashChangeEvent) => {
			// Preferences opening, closing or changing section (`ProfileBar`) doesn't move the page.
			if (onlyPreferencesDiffer(event.oldURL, event.newURL)) return;
			const link = previewMode ? undefined : takeSignInLink(window.location, scrubUrl, findProposal);
			if (link) {
				links.follow(link);
				return;
			}
			// A push notification clicked while this app was already open, and too frozen to answer the service
			// worker (a phone's, in the background): the address it opened, which an app with one window may take
			// as this fragment change rather than a load.
			const pushed = previewMode ? undefined : takePushRoom();
			if (pushed) {
				if (client) void followPush(client, pushed);
				return;
			}
			// The page's place is all in the fragment, so a destination pasted into this tab doesn't reload it: go there.
			// Back and Forward between the page's own places fire this too, after the router has restored them.
			const destination = readDestination(window.location);
			const here = destination.room === page.state.room && destination.thread === page.state.thread && !destination.message && !destination.user;
			if (!here || (!previewMode && (destination.server ?? homeServer()) !== client?.url)) followDestination(destination);
		};
		window.addEventListener('hashchange', hashChanged);
		document.addEventListener('click', apronLinkClicked);
		// The browser's network, which says whether the page is offline rather than reconnecting.
		const stopNetwork = watchNetwork((offline) => session.setNetwork(offline));
		serverInput = previewMode ? PREVIEW_SERVER : loadServerUrl() ?? defaultWebSocketUrl(window.location);
		displayName = previewMode ? 'Preview User' : loadDisplayName();
		recentServers = previewMode ? [] : loadRecentServers();
		notificationsEnabled = loadNotificationsEnabled();
		notificationsChoiceMade = notificationsChosen();
		installAnswered = installOfferAnswered();
		notificationState = notificationPermission();
		if (!previewMode) pushSettings.load();
		// Where images load from holds for an export read here too.
		mediaSettings.load();
		animationSettings.load();
		receiptSettings.load();
		webPushAvailable = webPushSupported();
		runsInstalled = isStandalone();
		// Push turned on or off, and descriptions put away, in another tab apply here too.
		const storageChanged = (event: StorageEvent) => {
			if (previewMode) return;
			pushSettings.storageChanged(event.key);
			// Not keeping history, or keeping less, chosen in another tab: this one stops or prunes too.
			historySettings.storageChanged(event.key);
			mediaSettings.storageChanged(event.key);
			animationSettings.storageChanged(event.key);
			receiptSettings.storageChanged(event.key);
			// A terminal closed, or shown again, in another tab is here too.
			closedTerminals.storageChanged(event.key);
			if (event.key === NOTIFY_SCOPES_KEY) notifyScopesSaved += 1;
			// A description put away or brought back in another tab is here too.
			if (event.key === HIDDEN_DESCRIPTIONS_KEY) hiddenDescriptions = loadHiddenDescriptions();
			// The install offer answered in another tab is answered here too.
			if (event.key === INSTALL_OFFER_KEY) installAnswered = installOfferAnswered();
		};
		window.addEventListener('storage', storageChanged);
		// Any input on the page means someone is attending it (§4.5 `idle`). Captured, so a
		// handler that stops an event's propagation doesn't hide it.
		const inputOptions = { capture: true, passive: true };
		const pressed = () => presence.input(true);
		const moved = () => presence.input();
		for (const type of ['keydown', 'pointerdown'] as const) window.addEventListener(type, pressed, inputOptions);
		for (const type of ['pointermove', 'wheel', 'touchmove'] as const) window.addEventListener(type, moved, inputOptions);
		// Chromium offers to install Apron: kept quiet, for the push setting to offer.
		const installOffered = (event: Event) => {
			event.preventDefault();
			installPrompt = event as InstallPromptEvent;
		};
		const installed = () => {
			installPrompt = undefined;
			installAnswered = true;
			answerInstallOffer();
		};
		window.addEventListener('beforeinstallprompt', installOffered);
		window.addEventListener('appinstalled', installed);
		// A push notification clicked with no tab open opens one at its room.
		const pushed = previewMode ? undefined : takePushRoom();
		const worker = navigator.serviceWorker;
		worker?.addEventListener('message', notificationClicked);
		let permission: PermissionStatus | undefined;
		navigator.permissions?.query({ name: 'notifications' }).then((status) => {
			permission = status;
			status.onchange = refreshNotificationPermission;
		}).catch(() => undefined);
		// A link's server (issue #32): one used here before is switched to at once; any other is offered on the
		// connect screen first, since connecting is up to the viewer. A notification's own room comes first.
		const link = pushed ? {} : readDestination(window.location);
		// A link without a server is for the page's own, wherever this browser was last; that one needs no asking.
		const start = previewMode ? undefined : startServer(serverInput, link, recentServers, window.location);
		const offeredServer = start?.offered;
		if (start && start.server !== normalizeWebSocketUrl(serverInput, window.location)) {
			serverInput = start.server;
			saveServerUrl(start.server);
		}
		const chat = new ChatClient(
			normalizeWebSocketUrl(serverInput, window.location),
			displayName,
			webSocketFactory,
			undefined,
			// The connection opened as the app started, to this server (`hooks.client.ts`), if it's still there.
			{ earlyConnection: takeEarlyConnection }
		);
		if (!previewMode) {
			// Made as the app started, and reading what it restores since (`$lib/history/startup`).
			historyKeeper = takeKeeper();
			keptRetention = historySettings.retention;
		}
		const keeper = historyKeeper;
		// The view from this device's last visit, while this one signs in and catches up: only for the session
		// saved here, which is the account it was kept for (a sign-in as anyone else drops it).
		void viewKeeper.restore(chat, (view) => {
			if (client !== chat) return;
			session.prime(view);
			showDirectory(chat);
		});
		// One window of this browser at a time connects to a server: this one while its client runs, until another
		// window takes it, which stops it here.
		const claim = previewMode ? undefined : new ServerClaim({
			lost: (url) => {
				if (client !== chat || chat.url !== url || elsewhere) return;
				elsewhere = url;
				chat.stop();
			}
		});
		const unsubscribe = chat.subscribe((next) => {
			serverUrl = chat.url;
			claim?.want(!elsewhere && next.status !== 'offline' && next.status !== 'idle' ? chat.url : undefined);
			session.apply(next, chat);
			showDirectory(chat);
			noteArrivals(next);
			// Whose command list to follow, signed in: the same `notifyAccount` key, and whether it is kept. Built in
			// place, as this runs on every snapshot, and followed only as it changes (or as its code failed to load).
			// Signed out, or signing in again (to another server, or as another user), none: the last one's commands
			// aren't offered or run meanwhile. A dropped connection on its way back (`disconnectedAt`) keeps them, as
			// it keeps the page.
			if (next.authenticated || next.disconnectedAt === undefined) {
				const lists = next.authenticated && next.capabilities['ext:command_list'] && next.capabilities.command && next.you;
				const key = lists ? `${chat.url}\n${next.you!.user_id}\n${next.passkeySession || next.keptSession ? 'kept' : ''}` : '';
				if (key !== commands.following || commands.retry) commands.follow(chat, next, key);
			}
		});
		// Each session the client begins goes on from what this device kept for its server.
		keeper?.watch(chat);
		// A link to a server not used here asks first (the connect screen, below). Until the viewer stays, this window
		// doesn't connect to the one it was on, nor take it from the window using it (`ServerClaim`): disconnected, as
		// the server pane's Disconnect leaves it, so connecting to either starts it (`stayAfterOffer`, `setUrl`).
		if (offeredServer) chat.disconnect();
		else chat.start();
		awaitingOffer = Boolean(offeredServer);
		client = chat;
		if (signInLink) links.follow(signInLink);
		void returning?.then((signInPage) => {
			const returned = signInPage.takeReturned();
			if (returned && client === chat) links.followReturn(returned, signInPage);
		});
		if (pushed) void followPush(chat, pushed);
		if (link.room) linked = { ...link, server: offeredServer ?? chat.url, room: link.room };
		if (offeredServer) {
			serverInput = offeredServer;
			offeringLink = true;
			openConnect();
		}
		return () => {
			stopFirstScreen();
			stopNetwork();
			memberListMedia.removeEventListener('change', memberListMediaChange);
			narrowMedia.removeEventListener('change', narrowMediaChange);
			window.removeEventListener('hashchange', hashChanged);
			document.removeEventListener('click', apronLinkClicked);
			window.removeEventListener('storage', storageChanged);
			for (const type of ['keydown', 'pointerdown'] as const) window.removeEventListener(type, pressed, inputOptions);
			for (const type of ['pointermove', 'wheel', 'touchmove'] as const) window.removeEventListener(type, moved, inputOptions);
			window.removeEventListener('beforeinstallprompt', installOffered);
			window.removeEventListener('appinstalled', installed);
			if (highlightTimer) clearTimeout(highlightTimer);
			viewport.dispose();
			presence.dispose();
			worker?.removeEventListener('message', notificationClicked);
			if (permission) permission.onchange = null;
			feedback.dispose();
			mentions.dispose();
			session.dispose();
			unsubscribe();
			claim?.dispose();
			void keeper?.stop();
			chat.stop();
		};
	});

	// --- Connecting ---

	// A link for an addition this browser proposed (§4.11.3) approves only on a connection signed in to the
	// account that proposed it: once this page's session has settled, it adds there, or says it can't.
	$effect(() => links.settle(snapshot));

	/** Replaces the page's URL without adding a history entry: through the router once it runs, else the browser. */
	function scrubUrl(url: string): void {
		try {
			replaceState(url, page.state);
		} catch {
			history.replaceState(history.state, '', url);
		}
	}

	/**
	 * The profile's "Sign in with a passkey" (or "with email") opens here too,
	 * carrying the handle typed there. `signIn` asks for the sign-in the server
	 * offers that this browser can use (signInScheme).
	 */
	function openConnect(options: { scheme?: Scheme; signIn?: boolean; name?: string; another?: boolean } = {}): void {
		if (previewMode) return;
		connectNewTab = Boolean(options.another);
		connectScheme = options.scheme ?? (options.signIn ? signInScheme(session.server, passkeyUnavailable) : undefined);
		// Asked to sign in here, it opens at signing in; otherwise at choosing the server (another, a link's, or this one again).
		connectChoosing = !options.scheme && !options.signIn;
		links.failure = undefined;
		if (options.name) displayName = options.name;
		connectOpen = true;
	}

	/** A mention picker opened (the composer's, a message being edited, a description): who can be named, fresh, unless joined. */
	function refreshMembers(): void {
		if (!paneRoom?.joined) listMembers(MEMBERS_FRESH_MS);
	}

	/** Asks `room_list` for the pane's members, unless a listing was answered within `maxAge`. */
	function listMembers(maxAge: number): void {
		const room = paneRoom;
		if (!client || !room || !session.ready || !session.canManageRooms) return;
		client.listMembers(room.id, maxAge).catch(() => undefined);
	}

	/**
	 * The connect screen was cancelled: this window stays on its server. Opened on a link's server, offered, it hasn't
	 * connected to it yet (`awaitingOffer`), and does now, unless another window has it: such as the one whose Connect
	 * to another server… opened this tab. Then this one says so, as when another window takes it, and Use here takes it.
	 */
	function stayAfterOffer(): void {
		connectOpen = false;
		connectNewTab = false;
		offeringLink = false;
		if (!client) return;
		serverInput = client.url;
		// Not once another window has taken it from this one (`elsewhere`): Use here takes it back.
		if (awaitingOffer && !elsewhere) {
			awaitingOffer = false;
			const chat = client;
			const url = chat.url;
			void serverHeldElsewhere(url).then((held) => {
				// Moved on meanwhile (another server, or the connect screen again): that decides.
				if (client !== chat || chat.url !== url || elsewhere || connectOpen) return;
				if (held) elsewhere = url;
				else chat.start();
			});
		}
	}

	/**
	 * Connect, from Connect to another server…: the server opens in a new tab, which offers to connect to it as it
	 * would for a link there, and this one goes back to its chat, connected as it was.
	 */
	function connectInNewTab(url: string): void {
		window.open(serverTabUrl(window.location, url), '_blank', 'noopener');
		stayAfterOffer();
	}

	/** Use here: this window takes its server back from the one that took it, and connects again. */
	function useHere(): void {
		if (!client || !elsewhere) return;
		elsewhere = undefined;
		client.start();
	}

	/**
	 * The server pane's Disconnect: whatever belonged to this server goes, the connection closes, and the connect
	 * screen opens, where connecting again (here, or to another server) is the way back. What was kept for it stays.
	 */
	function disconnect(): void {
		if (!client || previewMode) return;
		leaveBackend();
		client.disconnect();
		disconnected = true;
		openConnect();
	}

	/** The directory, from the session: media loads by its server frame, the kept view's until the server sends its own. */
	function showDirectory(chat: ChatClient): void {
		directory.apply(session.snapshot, serverOrigin(chat.url), chat.url, session.server);
	}

	/** The connect form was submitted: whatever belonged to the previous backend goes. */
	function leaveBackend(): void {
		awaitingOffer = false;
		drafts.open(undefined);
		selectedRoomId = undefined;
		activeThread = undefined;
		pendingOpen = undefined;
		pendingJoin = undefined;
		newThread = undefined;
		roomEdit.leave();
		selection.leave();
		mentions.reset();
		unread.reset();
		arrivals.reset();
		incomingMessages.reset();
		pushRoom = undefined;
		session.forget();
		directory.forget();
	}

	/**
	 * The one Notifications switch. On asks for permission from this tap, then turns on the
	 * page's notifications and, wherever push works here, push for this account, so Apron
	 * alerts this device whether it is open or closed. Off turns both off.
	 */
	async function toggleNotifications(): Promise<void> {
		// Using the switch is the choice the notifications offer asks for.
		notificationsChoiceMade = true;
		notifyOffer = undefined;
		if (notificationsActive) {
			notificationsEnabled = false;
			saveNotificationsEnabled(false);
			const chat = client;
			const account = pushAccount;
			if (chat && account && webPushActive) await pushSettings.turnOff(chat, account);
			return;
		}
		notificationState = await requestNotificationPermission();
		if (notificationState !== 'granted') return;
		notificationsEnabled = true;
		saveNotificationsEnabled(true);
		if (webPushAvailable) await pushHere();
	}

	/** The notifications offer's Turn on: the Notifications switch's, from the same tap. Refused, it stays off, and isn't offered again. */
	async function acceptNotifyOffer(): Promise<void> {
		await toggleNotifications();
		if (!notificationsActive) saveNotificationsEnabled(false);
	}

	/** The notifications offer's Not now: off, chosen, and not offered again. */
	function declineNotifyOffer(): void {
		notificationsChoiceMade = true;
		notifyOffer = undefined;
		saveNotificationsEnabled(false);
	}

	/** Permission changes in the browser's site settings, outside the page. */
	function refreshNotificationPermission(): void {
		notificationState = notificationPermission();
	}

	/** Sends a sample OS/browser notification without enabling ongoing mention alerts. */
	async function testNotifications(): Promise<NotificationTestResult> {
		if (typeof Notification === 'undefined' || !globalThis.isSecureContext) {
			notificationState = 'unsupported';
			return 'unsupported';
		}
		let permission: NotificationPermissionState = Notification.permission;
		if (permission === 'default') permission = await requestNotificationPermission();
		notificationState = permission;
		if (permission === 'denied') return 'denied';
		if (permission !== 'granted') return 'unsupported';
		const shown = await showNotification('Apron', { body: 'This is a test. New messages will show up like this.', tag: 'apron:test', renotify: true }, () => window.focus());
		return shown ? 'sent' : 'error';
	}

	/** Desktop alerts are opt-in and limited to the selected message types while Apron is away. */
	async function notifyMessage(event: MessageRecord, mention: boolean): Promise<void> {
		const room = session.rooms.find((candidate) => candidate.id === event.room_id);
		if (!room || !client) return;
		const body = notificationBody(plainTextOf(event));
		const id = accountPushId;
		// Without a `push_id`, the server's address stands in for it: each tab of this server alerts once for a message.
		const owner = id ?? client.url;
		const target: NotificationTarget = {
			tab: tabId, server: client.url, roomId: room.parentRoomId ?? room.id, ...(room.parentRoomId ? { threadId: room.id } : {}), messageId: event.message_id,
			...(id ? { pushId: id } : {}), group: notificationGroup(owner, room.id)
		};
		const shown = await showNotification(notificationTitle(senderName(event), room), {
			body: body || embedsLabel(event.body?.embeds) || 'New message',
			// One per message, shared with the server's push of it (§4.9) and with this server's other tabs, the second
			// replacing the first quietly; a newer message in the room closes it.
			tag: messageNotificationTag(owner, event.message_id),
			renotify: false,
			data: target
		}, () => openNotificationTarget(target));
		if (!shown && mention) playPing();
	}

	function openNotificationTarget(target: NotificationTarget): void {
		window.focus();
		if (target.tab === tabId && target.server === client?.url) openAtMessage(target.roomId, target.threadId, target.messageId);
	}

	/**
	 * Opens a notification's room or thread, then its message, as a link to it
	 * would (`revealLinkedMessage`). The message no longer there (deleted, or
	 * too far back) leaves the pane where it opened, as if none were named.
	 */
	function openAtMessage(roomId: string, thread: string | undefined, messageId: string | undefined): void {
		openDestination(roomId, thread);
		if (messageId) void revealLinkedMessage(roomId, thread, messageId, () => undefined);
	}

	/**
	 * The service worker relays a click on a notification it showed to the
	 * tabs, and asks each which account it is signed in to.
	 */
	function notificationClicked(event: MessageEvent): void {
		if (isJsonObject(event.data) && event.data.type === PUSH_ID_QUERY) {
			event.ports[0]?.postMessage({ pushId: accountPushId, tab: tabId });
			return;
		}
		const target = notificationClickTarget(event.data);
		if (target) openNotificationTarget(target);
		const pushed = pushClickTarget(event.data);
		if (pushed) openPushedRoom(pushed);
	}

	/** A push notification's room opens in a tab signed in to the account its `push_id` names. */
	function openPushedRoom(target: Pick<PushTarget, 'roomId' | 'pushId' | 'messageId'>): void {
		window.focus();
		pushRoom = target;
	}

	/**
	 * A tab opened for a push notification goes to the server of the account it
	 * was pushed for, if push is on for that account here and it isn't the
	 * remembered server, as the connect screen would.
	 */
	async function followPush(chat: ChatClient, target: Pick<PushTarget, 'roomId' | 'pushId' | 'messageId'>): Promise<void> {
		const id = target.pushId;
		if (id !== undefined) {
			for (const account of pushSettings.accounts) {
				if (pushSettings.pushId(account) !== id) continue;
				const server = accountServer(account);
				if (server && server !== chat.url) {
					leaveBackend();
					serverInput = server;
					saveServerUrl(server);
					chat.setUrl(server);
				}
				break;
			}
		}
		openPushedRoom(target);
	}

	/** Takes, and scrubs from the address bar, the room, `push_id` and message of a push notification this tab was opened for, in its fragment. */
	function takePushRoom(): Pick<PushTarget, 'roomId' | 'pushId' | 'messageId'> | undefined {
		const url = new URL(window.location.href);
		const fragment = new URLSearchParams(url.hash.slice(1));
		const roomId = fragment.get(PUSH_ROOM_PARAM) ?? undefined;
		const id = fragment.get(PUSH_ID_PARAM) || undefined;
		const messageId = fragment.get(PUSH_MESSAGE_PARAM) || undefined;
		if (roomId === undefined) return undefined;
		fragment.delete(PUSH_ROOM_PARAM);
		fragment.delete(PUSH_ID_PARAM);
		fragment.delete(PUSH_MESSAGE_PARAM);
		url.hash = fragment.toString();
		scrubUrl(url.toString());
		return roomId ? { roomId, ...(id ? { pushId: id } : {}), ...(messageId ? { messageId } : {}) } : undefined;
	}

	/** Pauses notifications everywhere (§4.5 `mute`): seconds from now, or until resumed. */
	function pauseNotifications(until: PausedUntil): Promise<void> {
		return client?.setMute(muteFor(until)) ?? Promise.resolve();
	}

	/** What to notify about, kept per account; push registers again with the new `triggers` at once. */
	function setNotifyScopes(scopes: string[]): void {
		if (!scopes.length) return;
		saveNotifyScopes(notifyKey, scopes);
		notifyScopesSaved += 1;
	}

	/**
	 * Chromium's install prompt, from the push setting's Install app button or the install offer's Install: offered
	 * once, and either answers the install offer, so it doesn't come back with the steps once the prompt is gone.
	 */
	async function installApp(): Promise<void> {
		const prompt = installPrompt;
		installPrompt = undefined;
		installAnswered = true;
		answerInstallOffer();
		await prompt?.prompt().catch(() => undefined);
	}

	/** The install offer's Not now, or Got it once its steps are read: not made again. */
	function declineInstallOffer(): void {
		installAnswered = true;
		answerInstallOffer();
	}

	/**
	 * Push for this account (§4.9), so this device is alerted while Apron is closed: with
	 * the Notifications switch, or its action while notifications are on but push isn't
	 * here yet (another account turned them on, or a sign-in since). Asks for permission
	 * first if need be, from this tap, and takes the browser's one subscription over
	 * from another server holding it. Off goes with the switch (`PushSettings.turnOff`).
	 */
	async function pushHere(): Promise<void> {
		const chat = client;
		const account = pushAccount;
		const key = webPushServerKey;
		const userId = session.you?.user_id;
		if (!chat || !account || !userId) return;
		if (webPushActive && webPushHeldBy) {
			if (key) await pushSettings.enable(chat, key, userId, webPushTriggers);
			return;
		}
		if (webPushActive) return;
		if (notificationState !== 'granted') notificationState = await requestNotificationPermission();
		if (notificationState !== 'granted') return;
		notificationsEnabled = true;
		saveNotificationsEnabled(true);
		await pushSettings.turnOn(chat, userId, key, webPushTriggers, session.ready);
	}

	/**
	 * Signing out: notes the account push is on for while `you` still names
	 * it, and returns what to do once the session is gone: push goes off for
	 * that account here, so its previews stop even if the server can't be
	 * told. A sign-out that fails never calls it, so push stays on.
	 */
	function signedOut(): () => void {
		const account = pushAccount;
		const chat = client;
		return () => {
			if (chat && account) void pushSettings.signedOut(chat, account);
			if (chat) void viewKeeper.forget(chat.url);
			// Unsent drafts aren't forgotten here, which signing in by a code or a link to this server also comes through:
			// whose they are is settled as the next session is ready (`draftKeeper.claim`), and an account's go with its
			// history (Sign out's Keep local history, `HistoryKeeper.forget`).
			// History kept here stays, for when this account signs in again: deleting it is its own choice (Sign out's
			// Keep local history, or Clear in Preferences).
			session.forget();
			if (chat) showDirectory(chat);
		};
	}

	function connected(options: { remember?: boolean } = {}): void {
		if (previewMode) return;
		if (client) {
			recentServers = rememberServer(recentServers, client.url, currentLook);
			// How it signed in here is offered first next time, through signing out too: a sign-out's guest isn't kept.
			const scheme = options.remember === false ? undefined : signedInScheme(client.snapshot());
			if (scheme) saveLastSignIn(client.url, scheme);
		}
		connectOpen = false;
		connectNewTab = false;
		offeringLink = false;
		disconnected = false;
		// Signed in here, however (a token or a code to its own server starts the client itself): nothing waits on the offer.
		awaitingOffer = false;
	}

	// --- Navigation and drafts ---

	/**
	 * Opens what the page's URL named, as far as this server shows it: the room
	 * (joined, or read without joining), then the thread under it once the
	 * room's threads are listed, then the message. Each step replaces the URL's
	 * history entry rather than adding one; the effect calls it again as each
	 * step lands.
	 */
	function openLinked(target: Destination & { server: string; room: string; searched?: boolean }): void {
		if (!client) return;
		const listed = (id: string) => session.rooms.some((room) => room.id === id);
		// A link names a thread by its room_id alone (Appendix A.4): it opens under the parent its record names.
		if (!target.thread) {
			const parent = threadParent(client, target.server, target.room);
			if (parent === undefined) return;
			if (parent) {
				linked = { ...target, room: parent, thread: target.room };
				return;
			}
		} else {
			// One that names a thread under the room it was in before it moved (§4.2.4) opens it where it is now.
			const parent = session.room(target.thread)?.parentRoomId ?? client.roomRecord(target.thread)?.parent_room_id;
			if (typeof parent === 'string' && parent !== target.room) {
				linked = { ...target, room: parent };
				return;
			}
		}
		// Until it has all opened, the URL keeps naming the whole link, so a reload tries it again.
		const keepLink = () => scrubUrl(addressOf(target.room, target.thread, target.message, target.user));
		if (activeRoom?.id !== target.room) {
			if (!listed(target.room) && !client.viewRoom(target.room)) {
				// Not among the rooms to join either, once those are listed: this server doesn't show it here.
				// A listing kept from before a drop doesn't count: the room may be newer than it.
				if ((session.snapshot.directory !== undefined && !session.snapshot.keptListings?.includes('')) || !session.canManageRooms) abandonLink('room');
				return;
			}
			session.chooseRoom(client, target.room);
			setDestination(target.room, undefined, 'replace');
			keepLink();
			return;
		}
		// A link to the room itself closes a thread open under it.
		if (!target.thread && activeThread) {
			setDestination(target.room, undefined, 'replace');
			keepLink();
			return;
		}
		if (target.thread && activeThread !== target.thread) {
			if (!listed(target.thread) && !client.viewRoom(target.thread)) {
				if (session.canManageRooms && (session.snapshot.threadDirectory[target.room] === undefined || session.snapshot.keptListings?.includes(target.room))) return;
				// The room's threads are listed without it: it moved to another room, or the room is as far as the link goes.
				const parent = session.canManageRooms ? threadParent(client, target.server, target.thread) : null;
				if (parent && parent !== target.room) linked = { ...target, room: parent };
				else if (parent !== undefined) abandonLink('thread');
				return;
			}
			showThread(target.room, target.thread, 'replace');
			keepLink();
			return;
		}
		linked = undefined;
		// On a phone the rooms list makes way for the pane, as picking a room does: its entry is the pane's now, so Back
		// doesn't show it again. Opening another room or thread above took the entry already.
		if (page.state.rooms) {
			try {
				replaceState(window.location.href, target.thread ? { room: target.room, thread: target.thread } : { room: target.room });
			} catch {
				// The router isn't started yet (in development): the list just stays its entry.
			}
		}
		mobilePane = 'main';
		if (target.message) void revealLinkedMessage(target.room, target.thread, target.message, () => abandonLink('message', target.searched));
		if (target.user) void revealLinkedUser(target.room, target.thread, target.user);
	}

	/**
	 * The parent of `roomId` if it is a thread, `null` if it isn't, or
	 * `undefined` until that is known. A room the user hasn't joined is looked
	 * up once (`room_list` with `room_id`, §4.2.1), and the link opens again
	 * when the answer comes; one the server won't list counts as no thread.
	 */
	function threadParent(chat: ChatClient, server: string, roomId: string): string | null | undefined {
		const joined = session.rooms.find((room) => room.id === roomId);
		if (joined) return joined.parentRoomId ?? null;
		const key = `${server} ${roomId}`;
		// A thread's record newer than the answer, as from its move (§4.2.4), says where it is now.
		const record = chat.roomRecord(roomId);
		if (linkedParents.get(key) && typeof record?.parent_room_id === 'string' && record.parent_room_id !== linkedParents.get(key)) linkedParents.set(key, record.parent_room_id);
		if (linkedParents.has(key)) return linkedParents.get(key);
		linkedParents.set(key, undefined);
		const settle = (parent: string | null) => {
			linkedParents.set(key, parent);
			if (linked && (linked.thread ?? linked.room) === roomId) linked = { ...linked };
		};
		chat.listMembers(roomId).then((listings) => settle(listings.find((listing) => listing.id === roomId)?.parentRoomId ?? null), () => settle(null));
		return undefined;
	}

	// --- Search ---

	/** Search can be opened: signed in, with rooms listed. */
	/** Search reads what's here and on this device: connected, or away and coming back (`away`), when it's what there is. */
	let canSearch = $derived(Boolean(client) && (session.ready || session.away));
	/** Search's shortcut (`searchKey`); none on a touch screen, which has no keys for it. */
	const searchHint = globalThis.matchMedia?.('(pointer: coarse)').matches ? undefined : '/';
	/** The shortcuts of search's two modes, beside their names, as this platform writes them; none on a touch screen. */
	const searchKeys = searchHint === undefined ? undefined : onMac() ? { rooms: '⌘K', messages: '⌘⌥/' } : { rooms: 'Ctrl K', messages: 'Ctrl Alt /' };

	/** What keeps this session's history on this device, if anything does: a session saved here, while keeping is on. */
	function sessionKeeper(): HistoryKeeper | undefined {
		return historyKeeper && session.passkeySession && client?.keptSessionFor(client.url) && historySettings.retention !== 'off' ? historyKeeper : undefined;
	}

	/** What Search looks through, in words: history kept on this device for this session, and what is loaded. */
	function searchNote(): string {
		if (!sessionKeeper()) return 'Messages loaded on this page.';
		const span = { '1': 'the last day', '7': 'the last week', '30': 'the last 30 days', '365': 'the last year' }[historySettings.retention as string];
		return `Messages kept on this device${span ? ` from ${span}` : ''}, and those loaded now.`;
	}

	/**
	 * Search's link to History: Preferences, at History. On a phone the profile bar that owns Preferences is in the
	 * rooms list, which shows first.
	 */
	function showHistoryPreferences(): void {
		if (mobilePane !== 'rooms' && window.innerWidth < NARROW_MAX) openRooms();
		preferencesOpener.open('history');
	}

	/** A search result picked: it opens where it is, as a link to it would, paging back to it. */
	function openFound(message: MessageRecord): void {
		if (!client) return;
		linked = { server: client.url, room: message.room_id, message: message.message_id, searched: true };
	}

	/**
	 * A room or thread picked in search: one shown opens as a mention of it would; any other as a
	 * link to it does, read without joining, under its room if it's a thread (`openLinked`).
	 */
	function openSwitched(roomId: string): void {
		if (!client) return;
		const room = session.rooms.find((candidate) => candidate.id === roomId);
		if (room && (room.parentRoomId === undefined || session.rooms.some((candidate) => candidate.id === room.parentRoomId))) openMentionedRoom(roomId);
		else linked = { server: client.url, room: roomId, searched: true };
	}

	/** Part of a link isn't here: the URL says where the page is instead, and a toast says what wasn't found. */
	function abandonLink(missing: 'room' | 'thread' | 'message', searched = linked?.searched): void {
		// A room or thread picked in search is searched for with no message.
		const found = linked?.message !== undefined;
		linked = undefined;
		feedback.error(!searched ? `The linked ${missing} isn’t available here.` : missing === 'message' ? 'That message is too far back to open here.' : found ? `That message’s ${missing} isn’t available here.` : `That ${missing} isn’t available here.`);
		scrubUrl(addressOf(selectedRoomId, activeThread));
	}

	/**
	 * Opens the profile card of a link's user (Appendix A.4) in the open room
	 * or thread. A member it doesn't list is looked for there first, since a
	 * large room may list only its recently active members (§4.2.1); the card
	 * opens either way, and says whether they are in the room. It sits by
	 * their row in the member list when that shows them, else by the room's name.
	 */
	async function revealLinkedUser(roomId: string, thread: string | undefined, userId: string): Promise<void> {
		const chat = client;
		if (!chat) return;
		const paneId = thread ?? roomId;
		const room = session.rooms.find((candidate) => candidate.id === paneId);
		const member = room?.members?.some((candidate) => candidate.user_id === userId) || await chat.findMember(paneId, userId).catch(() => false);
		if (client !== chat || activeRoom?.id !== roomId || activeThread !== thread) return;
		await tick();
		const anchor = document.querySelector<HTMLElement>(`button.ap-member-who[data-user-id="${CSS.escape(userId)}"]`)
			?? document.querySelector<HTMLElement>('.ap-roomhead-name');
		if (anchor && !profileCard.current) profileCard.toggle({ anchor, userId, member });
		consumeAnchors(roomId, thread, 'user');
	}

	/**
	 * Scrolls to a linked message in the open room or thread, loading back to
	 * it as far as it takes (`loadBackTo`). Only the linked room or thread is
	 * searched; `missing` runs when the message isn't in it. Stopped (Cancel,
	 * or the retention), it stays where it opened, and the job bar says why.
	 */
	async function revealLinkedMessage(roomId: string, thread: string | undefined, id: string, missing: () => void): Promise<void> {
		const paneId = thread ?? roomId;
		const isOpen = () => activeRoom?.id === roomId && activeThread === thread;
		// Loaded and caught up: a room restored from history kept on this device is loaded before what came since
		// arrives, and a message from then (a notification's, as often as not) would read as not there.
		await until(() => Boolean(session.room(paneId)?.loaded && paneCaughtUp) || !isOpen(), JUMP_WAIT_MS * 2);
		const ended = await loadBackTo(paneId, id, isOpen);
		if (!isOpen()) return;
		if (ended !== 'found') {
			if (ended === 'absent') missing();
			return;
		}
		// Not shown (its row didn't draw in time): the address keeps it, so a reload tries again.
		if (await jumpToMessage(id)) consumeAnchors(roomId, thread, 'message');
	}

	/**
	 * Loads a room's or thread's history (`paneId`) back to message `id` and into the pane, while `still` holds, as
	 * far as it takes, under the job bar (`Backfill`), keeping the reader's place as it lands: how it ended. Found when
	 * it is loaded there now; `absent` once what is loaded reaches back past where it would be (a `message_id` is the
	 * `log_id` it was created at, §2).
	 */
	async function loadBackTo(paneId: string, id: string, still: () => boolean): Promise<BackfillEnd['end']> {
		// There already: on to it at once, as before anything was loaded for it.
		if (session.room(paneId)?.timeline.events[id]) return 'found';
		return (await loadBack({ rooms: [paneId], message: id, show: true, still })).end;
	}

	/**
	 * Loads back to a message (`Backfill.run`), keeping the reader's place in the open pane as what it loads lands, and
	 * leaving undrawn what lies between (`HistoryGaps`): the one way the page loads back to one, for a link or a quote.
	 */
	function loadBack(ask: BackfillAsk): Promise<BackfillEnd> {
		return gaps.loadFar(ask.message ?? '', () => backfill.run(ask));
	}

	/**
	 * A link's message or user (or a notification's message) has been shown: it only says where to look once, so the
	 * URL stops naming it. Kept, a reload (the update notice's Reload, a tab or an app brought back at its address)
	 * would go back to that message or card every time, however far you had read since, rather than open the pane as
	 * any visit does, at its New divider. The other, if the link named both and it is still opening, stays until it
	 * has been shown too. Not once the page has gone elsewhere: its URL names that place now.
	 */
	function consumeAnchors(roomId: string, thread: string | undefined, shown: 'message' | 'user'): void {
		if (activeRoom?.id !== roomId || activeThread !== thread) return;
		const named = readDestination(window.location);
		scrubUrl(addressOf(roomId, thread, shown === 'message' ? undefined : named.message, shown === 'user' ? undefined : named.user));
	}

	/**
	 * The page's URL for a destination: its server (left out where it's the one
	 * the page connects to anyway), room, thread, and a link's message and user
	 * while it opens. Never anything that signs in.
	 */
	function addressOf(roomId: string | undefined, thread?: string, message?: string, user?: string): string {
		const server = client && !previewMode ? { server: client.url } : {};
		return destinationUrl(window.location.href, { ...server, ...(roomId ? { room: roomId } : {}), ...(thread ? { thread } : {}), ...(message ? { message } : {}), ...(user ? { user } : {}) }, homeServer());
	}

	/** The server the page connects to when nothing says otherwise: a URL without `server` names it. */
	function homeServer(): string {
		return normalizeWebSocketUrl(defaultWebSocketUrl(window.location), window.location);
	}

	/**
	 * Copies a link to a message that any Apron app opens (Appendix A.4): its
	 * server, the room or thread it's in, and the message itself.
	 */
	async function copyMessageLink(event: MessageRecord): Promise<boolean> {
		const destination = destinationOf(event);
		if (!destination || !client) return false;
		try {
			await navigator.clipboard.writeText(writeApronLink({ server: client.url, room: destination.thread ?? destination.room, message: event.message_id }));
			return true;
		} catch {
			feedback.error('Unable to copy the link');
			return false;
		}
	}

	/** Copies a link to the open room, or to the thread open in it by its room_id, that any Apron app opens (Appendix A.4). */
	async function copyPaneLink(): Promise<boolean> {
		const roomId = activeThread ?? activeRoom?.id;
		if (!roomId || !client) return false;
		try {
			await navigator.clipboard.writeText(writeApronLink({ server: client.url, room: roomId }));
			return true;
		} catch {
			feedback.error('Unable to copy the link');
			return false;
		}
	}

	/**
	 * Opens an Apron link from a message here, in place of the link.apron.chat
	 * page (Appendix A.4). A link to this server, or one without a server, opens
	 * its room, message or user. One to another server asks before switching
	 * this tab to it (a plain click opens such a link in a new tab instead,
	 * `apronLinkClicked`). One with a token asks before signing in, as a
	 * sign-in link does. Opening never acts.
	 */
	function openApronLink(link: ApronLink): void {
		if (!client || previewMode) return;
		const server = link.server ?? client.url;
		if (link.token) {
			links.follow({ token: link.token, server, ...(link.state ? { state: link.state } : {}) });
			return;
		}
		followDestination({ server, ...(link.room ? { room: link.room, ...(link.message ? { message: link.message } : {}), ...(link.user ? { user: link.user } : {}) } : {}) });
	}

	/**
	 * Goes to a destination named after the page loaded: a fragment pasted
	 * into this tab, or an Apron link clicked. Without a server it is the
	 * page's own, as on load. On this server it opens at once; on another, the
	 * connect screen asks first, as for a server not used before, and the
	 * destination opens once connected there (or goes if the viewer stays).
	 */
	function followDestination(destination: Destination): void {
		if (!client || !destination.room) return;
		const server = previewMode ? client.url : destination.server ?? homeServer();
		if (server !== client.url) {
			serverInput = server;
			offeringLink = true;
			openConnect();
		}
		linked = { ...destination, server, room: destination.room };
	}

	/**
	 * A plain click on an Apron link anywhere on the page opens it here (`openApronLink`); a modified one is left to the browser.
	 * A place on another server opens this app in a new tab instead (`elsewhereUrl`), so the connection here stays.
	 * A token's link still opens here: signing in asks first, and a `state` is this tab's own.
	 */
	function apronLinkClicked(event: MouseEvent): void {
		if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]');
		const link = anchor ? readApronLink(anchor.getAttribute('href') ?? '') : undefined;
		if (!link) return;
		event.preventDefault();
		if (client && !previewMode && !link.token && link.server !== undefined && link.server !== client.url) {
			window.open(elsewhereUrl(window.location, link, homeServer()), '_blank', 'noopener');
			return;
		}
		openApronLink(link);
	}

	function chooseRoom(room: RoomSnapshot): void {
		if (!client) return;
		mentions.clearRoom(room.id);
		session.chooseRoom(client, room.id);
		setDestination(room.id, undefined);
		closeRooms();
		(editor ?? composer)?.focus();
	}

	/**
	 * Shows the rooms list over the open room or thread (phones), as a history
	 * entry of its own: Back or the list's › returns to it (picking the open
	 * room folds its threads, staying in the list), and picking another takes
	 * the entry's place.
	 */
	function openRooms(): void {
		mobilePane = 'rooms';
		if (page.state.rooms || selectedRoomId === undefined) return;
		// A link's message or user still opening goes from the address first: its entry, and the list's above it,
		// would otherwise differ only once it was shown, and Back to the room would take the link again.
		const address = addressOf(selectedRoomId, activeThread);
		if (address !== window.location.href) scrubUrl(address);
		try {
			pushState('', { ...(activeThread ? { room: selectedRoomId, thread: activeThread } : { room: selectedRoomId }), rooms: true });
		} catch {
			// The router isn't started yet (in development): the list just isn't an entry Back leaves.
		}
	}

	/** Returns from the rooms list to the room or thread it opened over: Back, while the list is the current entry. */
	function closeRooms(): void {
		mobilePane = 'main';
		if (page.state.rooms) window.history.back();
	}

	/** Drafts are kept per room, and a thread is a room of its own. */
	function draftKey(roomId: string): string {
		return JSON.stringify([client?.url ?? serverInput, roomId]);
	}

	/** A room's or thread's edit (its title and description) is kept as a draft beside its messages' (`draftKey`). */
	function editDraftKey(roomId: string): string {
		return JSON.stringify([client?.url ?? serverInput, roomId, 'edit']);
	}

	/**
	 * Moves the pane to a room or one of its threads, keeping each destination's
	 * draft and reply. Each move is a history entry, so Back returns to the
	 * previous room or thread; the first one replaces the entry the page opened with.
	 */
	function setDestination(roomId: string, thread: string | undefined, history: 'push' | 'replace' = 'push'): void {
		if (selectedRoomId === roomId && activeThread === thread) return;
		recordDestination(roomId, thread, selectedRoomId === undefined ? 'replace' : history);
		selectedRoomId = roomId;
		activeThread = thread;
		drafts.open(draftKey(thread ?? roomId));
		roomEdit.leave();
		newThread = undefined;
		selection.leave();
		picker = undefined;
		if (typingIn && typingIn.room !== (thread ?? roomId)) stopTyping();
		composer?.reset();
		editorsAsk = undefined;
		mentions.clearUnseen();
		mentions.clearRoom(roomId);
		if (thread) mentions.clearRoom(thread);
		viewport.openPane();
		// A thread's failed load is about that thread: leaving it takes the toast too.
		feedback.dismiss(threadError);
	}

	/** Writes the destination into the page's history entry, unless it is already there. */
	function recordDestination(roomId: string, thread: string | undefined, history: 'push' | 'replace'): void {
		const address = addressOf(roomId, thread);
		if (page.state.room === roomId && page.state.thread === thread) {
			// The same room on another server (after switching) still names the new server.
			if (address !== window.location.href) scrubUrl(address);
			return;
		}
		try {
			// A destination picked from the phone's rooms list takes the list's entry: Back doesn't return to the list.
			(history === 'push' && !page.state.rooms ? pushState : replaceState)(address, thread ? { room: roomId, thread } : { room: roomId });
		} catch {
			// The router isn't started yet (in development): this destination just isn't recorded.
		}
	}

	/**
	 * Returns to a destination from the history. A room left since can't be
	 * shown, so its entry becomes the current destination; a thread left since
	 * is read without joining, or else its room opens instead.
	 */
	function revisit(roomId: string, thread: string | undefined): void {
		if (!client || (selectedRoomId === roomId && activeThread === thread)) return;
		const listed = (id: string) => session.rooms.some((room) => room.id === id);
		if (!listed(roomId)) {
			if (selectedRoomId !== undefined) recordDestination(selectedRoomId, activeThread, 'replace');
			return;
		}
		if (thread && !listed(thread) && !client.viewRoom(thread)) thread = undefined;
		if (activeRoom?.id !== roomId) session.chooseRoom(client, roomId);
		if (thread) showThread(roomId, thread, 'replace');
		else setDestination(roomId, undefined, 'replace');
		mobilePane = 'main';
	}

	/** Opens a room, or a thread under it, switching the top-level room first when it differs. */
	function openDestination(roomId: string, thread: string | undefined): void {
		if (!client) return;
		if (activeRoom?.id !== roomId) session.chooseRoom(client, roomId);
		if (thread) showThread(roomId, thread);
		else setDestination(roomId, undefined);
		closeRooms();
	}

	/** Opens a thread from the sidebar: under the open room, or, with news, under another, whose room it opens too. */
	function chooseThread(thread: string): void {
		const parent = session.rooms.find((room) => room.id === thread)?.parentRoomId ?? activeRoom?.id;
		if (parent === undefined) return;
		if (parent !== activeRoom?.id) {
			openDestination(parent, thread);
			(editor ?? composer)?.focus();
			return;
		}
		showThread(parent, thread);
		closeRooms();
		(editor ?? composer)?.focus();
	}

	/** Shows a thread at its latest reply, as a room opens, loading it again if its last load failed. */
	function showThread(roomId: string, thread: string, history: 'push' | 'replace' = 'push'): void {
		setDestination(roomId, thread, history);
		// A failed load stays failed until the thread is opened again.
		if (session.rooms.find((room) => room.id === thread)?.recoveryError) loadThread(thread);
	}

	/**
	 * A thread card opens its thread. One you haven't joined is read through
	 * its history without joining it (joining logs a membership for everyone,
	 * §4.2.2); replying or Join makes it live.
	 */
	function openThreadCard(thread: string): void {
		if (!client) return;
		if (!session.rooms.some((room) => room.id === thread) && !client.viewRoom(thread)) {
			joinRoom(thread);
			return;
		}
		chooseThread(thread);
	}

	/**
	 * Loads a thread's history, or a room's read without joining it (§4.3); a failure the client recorded is reported once. One the server refuses for a
	 * while (`retry_after`) isn't a failure: the client waits it out and loads again, the timeline counting down
	 * meanwhile. A load that succeeds takes the last failure's toast away.
	 */
	function loadThread(roomId: string): void {
		client?.loadRoom(roomId).then(() => feedback.dismiss(threadError), (cause: unknown) => {
			if (!session.rooms.find((room) => room.id === roomId)?.recoveryError) return;
			threadError = feedback.error(cause, session.rooms.find((room) => room.id === roomId)?.parentRoomId === undefined ? 'Unable to load room' : 'Unable to load thread');
		});
	}

	function backToRoom(): void {
		if (!activeRoom) return;
		setDestination(activeRoom.id, undefined);
		(editor ?? composer)?.focus();
	}

	function threadTitle(thread: string): string {
		return threads.find((entry) => entry.id === thread)?.title ?? thread;
	}

	// --- Composing ---

	function composerInput(): void {
		// The draft changed under the ask: Send asks again about what it mentions then.
		editorsAsk = undefined;
		// A draft that mentions no one starts the hint's checkbox afresh.
		if (!composerMentions.length && paneRoom && paneRoom.id in addMentionedChoices) forgetAddMentioned(paneRoom.id);
		drafts.saveText();
		if (!client || !paneRoom) return;
		// A live message shows itself as it is typed: no typing indicator besides.
		if (liveLoaded?.composing) return;
		const roomId = paneRoom.id;
		// Typing somewhere else now: it ends where it was, rather than show there until it runs out.
		if (typingIn && typingIn.room !== roomId) stopTyping();
		// An emptied draft is no longer being written.
		if (!drafts.text.trim()) {
			stopTyping();
			return;
		}
		client.sendTyping(roomId, true);
		typingIn = { room: roomId };
	}

	/** Your typing indicator ends where it shows: you stopped, sent, or went elsewhere. */
	function stopTyping(): void {
		if (!typingIn) return;
		client?.sendTyping(typingIn.room, false);
		typingIn = undefined;
	}

	/**
	 * Adds whom the draft mentions who isn't in the open room or thread before it goes, as the line over the composer
	 * says (its checkbox): its chips' people, and a role's holders when no one here holds it. Never for a command, which
	 * says itself what it does with whom it names. True when it is adding, and the draft waits.
	 */
	function addMentionedFirst(room: RoomSnapshot, text: string): boolean {
		const userIds = mentionedToAdd(text);
		if (!userIds.length) return false;
		// Adding elsewhere: one at a time, so this draft waits for it rather than take its place.
		if (mentionAdding && mentionAdding.roomId !== room.id) {
			feedback.error('Still adding people elsewhere: send again in a moment');
			return true;
		}
		mentionAdding = { roomId: room.id, userIds, text, files: stagedIds() };
		void addMentionedAndSend();
		return true;
	}

	/** Whom the draft would add first, as the line over the composer says, its checkbox ticked: none for a command. */
	function mentionedToAdd(text: string): string[] {
		if (!addMentioned) return [];
		// Whom the line names, but a role's holders only if the draft still names the role outside code now: the line
		// checks that only as the roles named change.
		const action = composerAction(text, { command: session.capabilities.command, rooms: false });
		if (action.kind !== 'message') return [];
		const roles = mentionedOutside.some(({ role }) => role) ? new Set(markdownRoles(action.text)) : undefined;
		return mentionedOutside.filter(({ id, role }) => !role || roles?.has(role) || composerMentions.includes(id)).map(({ id }) => id);
	}

	/** The pane's draft went, or mentions no one now: its line's checkbox starts from the default again. */
	function forgetAddMentioned(roomId: string): void {
		if (!(roomId in addMentionedChoices)) return;
		const { [roomId]: _, ...rest } = addMentionedChoices;
		addMentionedChoices = rest;
	}

	/** The draft's staged files, as `mentionAdding.files` keeps them. */
	function stagedIds(): string {
		return drafts.files.map((file) => file.id).join(' ');
	}

	/**
	 * Adds them (`room_join`, §4.2.2), then sends the draft, saying who the server wouldn't add. Send waits meanwhile in
	 * that pane (`holdSend`). The draft goes only if, once they're in, its pane is open and it is still the draft that
	 * was sent; else it waits there to be sent again.
	 */
	async function addMentionedAndSend(): Promise<void> {
		const adding = mentionAdding;
		if (!client || !adding) return;
		const refused = await addMembers(client, adding.roomId, adding.userIds);
		if (mentionAdding === adding) mentionAdding = undefined;
		if (refused.length) feedback.error(couldNotAdd(refused, (userId) => directory.name({ user_id: userId })));
		if (paneRoom?.id !== adding.roomId) return;
		(editor ?? composer)?.focus();
		if (drafts.text !== adding.text || stagedIds() !== adding.files) return;
		// It goes, whoever was added, and mentions them, so a role no one here held mentions its holders now that
		// they're here.
		sendMessage(true, adding.userIds.filter((userId) => !refused.some((refusal) => refusal.userId === userId)));
	}

	/** Settles once `previews` have (or the page is left) and `joining` has, holding Send in `roomId` meanwhile (`previewWaits`). */
	function awaitPreviews(roomId: string, previews: Promise<void>, joining: Promise<unknown> | undefined): Promise<unknown> {
		let release!: () => void;
		const released = new Promise<void>((resolve) => (release = resolve));
		previewWaits = new Map(previewWaits).set(roomId, release);
		return Promise.all([joining, Promise.race([previews, released])]).finally(() => {
			if (previewWaits.get(roomId) !== release) return;
			const rest = new Map(previewWaits);
			rest.delete(roomId);
			previewWaits = rest;
		});
	}

	/**
	 * Messages waiting for their link previews go now, with what they have: the page is being put away, or hidden
	 * (a phone may freeze and discard a hidden tab without a pagehide), and their drafts are already cleared.
	 */
	function releasePreviewWaits(): void {
		for (const release of previewWaits.values()) release();
	}

	/** Escape: an ask whether they may edit the message goes away, the draft unsent. True when there was one. */
	function dismissMentionAsk(): boolean {
		if (!editorsAsk) return false;
		editorsAsk = undefined;
		return true;
	}

	/**
	 * Before a message that mentions people and holds a checklist goes, asks whether they may edit its text, so they
	 * can tick it (`ext:editors`): only where the server shares text, and only for a draft that goes as a message.
	 * `added`: whom the ask to add who it mentions added. True when it asked, and the draft waits.
	 */
	/**
	 * A message goes through the room's queue, connected or not: the composer empties, and it shows after the
	 * timeline, as yours, until the timeline has it (`pending`'s tail). It goes in its turn once connected (`outbox`).
	 * Its files go with it, kept on this device meanwhile (`queueFiles`). Only a message: commands wait in the composer,
	 * as they need the server there and then; so does a first post in a room read without joining, which joins it, and
	 * one that adds whom it mentions (the line over the composer, ticked). `asked` and `added` as `sendMessage`'s.
	 */
	function queueMessage(asked: boolean, added: readonly string[], editors?: boolean, connected = false): void {
		const room = paneRoom;
		if (!room) return;
		const staged = drafts.files;
		if (!drafts.text.trim() && !staged.length) return;
		const action = composerAction(drafts.text, queueing(), [...new Set([...composerMentions, ...added])]);
		if (action.kind !== 'message') {
			feedback.error('Commands run once you’re back online');
			return;
		}
		if (!action.text.trim() && !staged.length) return;
		if (!room.joined && session.canManageRooms) {
			feedback.error('Join once you’re back online');
			return;
		}
		// Connected, whom it mentions was added first (`addMentionedFirst`). Not connected, adding them waits with the draft.
		if (!connected && (asked ? added.length : mentionedToAdd(drafts.text).length)) {
			feedback.error('Add people once you’re back online');
			return;
		}
		// Connected, it was asked already.
		if (!connected && editors === undefined && askEditors(room, drafts.text, [])) return;
		const key = draftKey(room.id);
		const mentions = [...new Set([...composerMentions, ...(connected ? added : [])])];
		const message: QueuedMessage = {
			kind: 'message', id: makeRequestId('message'), text: action.text, ...(drafts.reply ? { reply: drafts.reply } : {}), ...(mentions.length ? { mentions } : {}),
			...(drafts.dismissed.length ? { dismissed: drafts.dismissed } : {}), ...(editors ? { editors: true } : {}), at: Date.now()
		};
		const draft = { text: drafts.text, reply: drafts.reply, dismissed: drafts.dismissed };
		forgetAddMentioned(room.id);
		clearComposer(room.id);
		if (staged.length) {
			queueFiles(key, message, staged, () => {
				if (drafts.restore(key, draft.text, draft.reply, staged, draft.dismissed)) (editor ?? composer)?.focus();
			}, connected);
			// Not sent at once (its files are readied first): your typing ends now.
			if (connected) client?.sendTyping(room.id, false);
		} else {
			afterFiling(key, () => drafts.queue(key, message));
		}
		// Sent first, a message ends your typing by itself, with no word of its own.
		outbox.flush();
		stopTyping();
		(editor ?? composer)?.focus();
		viewport.pin();
	}

	/** Each key's message whose files are being readied to queue: what's queued there after it waits for it, to go after it. */
	const filing = new Map<string, Promise<void>>();

	/** Does `then` once `key`'s files being readied are queued: at once if none are. */
	function afterFiling(key: string, then: () => void): void {
		const before = filing.get(key);
		if (before) keepFiling(key, before.then(then));
		else then();
	}

	function keepFiling(key: string, step: Promise<void>): void {
		const done: Promise<void> = step.catch(() => undefined).finally(() => {
			if (filing.get(key) === done) filing.delete(key);
		});
		filing.set(key, done);
	}

	/**
	 * `staged` as they go (`readying`, or as each was readied as it was staged): a file that couldn't be readied was
	 * already taken off with its reason; the rest go, each under the name it was given on the draft, if renamed.
	 */
	async function readiedFiles(staged: readonly StagedFile[], readying = staged.map(({ prepared }) => prepared)) {
		const readied = await Promise.allSettled(readying);
		const ready = readied.flatMap((result, index) => (result.status === 'fulfilled' ? [{ ...result.value, ...(staged[index].title ? { title: staged[index].title } : {}) }] : []));
		return { readied, ready };
	}

	/**
	 * Queues `message` with the files staged for it, once they're readied (an image shrunk, as it would be online):
	 * kept on this device until written, but only for this visit where drafts aren't kept (Retention: Don't keep). Past
	 * QUEUED_FILES_MAX_BYTES waiting here all together, the draft comes back (`restore`) where it would wait for the
	 * connection; `connected`, it goes all the same, kept for this visit only, as a large file sent online always was.
	 * With the code not loaded, the draft comes back.
	 */
	function queueFiles(key: string, message: QueuedMessage | QueuedEdit, staged: readonly StagedFile[], restore: () => void, connected: boolean): void {
		keepFiling(key, (filing.get(key) ?? Promise.resolve()).then(async () => {
			const loading = queuedFiles.load();
			const { ready } = await readiedFiles(staged);
			if (!ready.length && message.kind === 'message' && !message.text.trim()) return;
			// None readied (each said why): the text goes by itself (an edit, without them).
			if (!ready.length) {
				drafts.queue(key, message);
				outbox.flush();
				return;
			}
			const files = await loading;
			const waiting = [...drafts.allQueued.values()].flat().reduce((sum, each) => sum + queuedFilesOf(each).reduce((size, file) => size + file.size, 0), 0);
			const over = waiting + ready.reduce((sum, { file }) => sum + file.size, 0) > files.QUEUED_FILES_MAX_BYTES;
			if (over && !connected) {
				feedback.error('Too much is waiting to send');
				restore();
				return;
			}
			const held = files.holdFiles(message.id, ready, draftKeeper.keeps() && !over);
			// Not kept after all (no room on this device): it goes if the page stays, and says so where it waits.
			held.kept.catch(() => {
				if (!session.ready) feedback.error('The file won’t outlast a reload');
			});
			drafts.queue(key, { ...message, files: held.files });
			outbox.flush();
		}).catch((cause: unknown) => {
			feedback.error(cause, 'Unable to attach the file');
			restore();
		}));
	}

	/** What the composer's text reads as, for the queue. */
	function queueing() {
		return { command: session.capabilities.command, rooms: session.canManageRooms, members: true, append: session.capabilities['embed:append'], serves: commands.serves };
	}

	/** A queued message back into the composer to change, after anything typed there since. */
	async function editQueued(key: string, id: string): Promise<void> {
		if (key !== drafts.current || !(await leaveEdit())) return;
		const action = drafts.queuedIn(key).find((each) => each.id === id);
		if (action?.kind !== 'message' || !canTakeBack(action)) return;
		const message = drafts.unqueue(key, id) as QueuedMessage;
		outbox.taken(key, id);
		drafts.add(key, message.text, message.reply);
		if (message.files?.length) void filesBack(key, message.files);
		if (message.mentions?.length) composerMentions = [...new Set([...composerMentions, ...message.mentions])];
		// The link previews it had removed stay removed.
		if (message.dismissed?.length) drafts.dismissed = [...new Set([...drafts.dismissed, ...message.dismissed])];
		(editor ?? composer)?.focus();
	}

	/** A queued message's files back on `key`'s draft, as they were readied: what this device no longer has, said so. */
	async function filesBack(key: string, files: readonly QueuedFile[]): Promise<void> {
		const loaded = await queuedFiles.load().catch(() => undefined);
		const back = loaded ? await loaded.filesBack(files) : [];
		loaded?.dropFiles(files);
		if (back.length < files.length) feedback.error('The attached file is no longer on this device');
		drafts.stage(back.map((file): StagedFile => ({ id: `staged-${++stagedCount}`, file: file.file, prepared: Promise.resolve(file) })), key);
	}

	function discardQueued(key: string, id: string): void {
		const action = drafts.queuedIn(key).find((each) => each.id === id);
		if (!action || midAttempt(action, outbox.sending)) return;
		drafts.unqueue(key, id);
		outbox.taken(key, id);
		if (queuedFilesOf(action).length) dropQueuedFiles(queuedFilesOf(action));
	}

	/** One the server refused goes again, as a new request, in its place in the queue. */
	function retryQueued(key: string, id: string): void {
		const action = drafts.queuedIn(key).find((each) => each.id === id);
		const roomId = pending.item(id)?.roomId;
		// A reaction set is the whole set: its change goes again onto your reactions as they are now (and any queued
		// since), so it neither takes back what came after it nor sends what was refused with it twice.
		if (action?.kind === 'reactions' && action.failed !== undefined && client && roomId !== undefined) {
			drafts.unqueue(key, id);
			const was = [...(queuedReactions(drafts.queuedIn(key), action.target) ?? client.ownReactions(action.target))];
			change(roomId, { kind: 'reactions', id: makeRequestId('reactions'), at: Date.now(), target: action.target, emojis: reappliedReactions(action, was), was, about: action.about, ...joinsFor(roomId) });
			return;
		}
		outbox.retry(key, id);
	}

	function askEditors(room: RoomSnapshot, text: string, added: readonly string[]): boolean {
		if (!session.editors || !session.canEdit) return false;
		const action = composerAction(text, { command: session.capabilities.command, rooms: false });
		if (action.kind !== 'message' || !hasTaskItems(action.text)) return false;
		const userIds = [...new Set([...composerMentions, ...added])].filter((userId) => !directory.isMe(userId) && !isSystemId(userId));
		if (!userIds.length) return false;
		editorsAsk = { roomId: room.id, userIds, added: [...added], text, files: stagedIds() };
		return true;
	}

	/** The ask's answer: the draft goes, editable by who it mentions or not, if it is still the draft asked about. */
	function answerEditors(share: boolean): void {
		const ask = editorsAsk;
		editorsAsk = undefined;
		(editor ?? composer)?.focus();
		if (!ask || paneRoom?.id !== ask.roomId || drafts.text !== ask.text || stagedIds() !== ask.files) return;
		sendMessage(true, ask.added, share);
	}

	/**
	 * Sends the composer's text: a message with the draft's mentions (§3.5) and
	 * previews of its GitHub links as `link` embeds (§4.8.1), or
	 * with capability `command` a command (§4.1), which `/nick`, `/join`, `/leave`,
	 * `/topic`, `/kick` and `/invite` turn into the requests they spell. A
	 * command's failure shows as a local notice in the pane, where its replies
	 * land too.
	 *
	 * `asked`: whom it mentions who wasn't here was added first (`addMentionedFirst`), or needn't be, so it goes as it
	 * is; `added`, whom that added, which it mentions besides its chips, such as the holders of a role no one here held
	 * when it was written.
	 * `editors`: the ask whether they may edit it was answered (EditorsPrompt), and how.
	 */
	function sendMessage(asked = false, added: readonly string[] = [], editors?: boolean): void {
		if (!client || !paneRoom) return;
		recalled.delete(draftKey(paneRoom.id));
		// Typing live (`/live`) goes on its own stream: Send ends it, connected; it never joins the queue.
		if (composingLive) {
			if (!canCompose) return;
			editorsAsk = undefined;
			liveComposer?.send();
			(editor ?? composer)?.focus();
			return;
		}
		if (!canCompose) {
			if (canQueue) queueMessage(asked, added, editors);
			return;
		}
		// Adding who it mentions: it goes once they're in (`addMentionedAndSend`).
		if (mentionAdding && mentionAdding.roomId === paneRoom.id) return;
		editorsAsk = undefined;
		// `/live` starts with an empty composer: files staged first would wait unseen, so they go or stay first.
		if (drafts.files.length && snapshot.capabilities['embed:append'] && /^\/live\s*$/.test(drafts.text) && !(snapshot.capabilities.command && commands.serves('live'))) {
			feedback.error('Send or remove the attached files before typing live');
			return;
		}
		// `/help` where the server's commands are known opens the command reference instead, and asks for the list anew
		// (the extension's suggested convention): the text goes, and a reply or files stay. Not known (not yet listed, or
		// the list couldn't be had), `/help` goes to the server, as without the extension.
		if (snapshot.capabilities.command && snapshot.capabilities['ext:command_list'] && commands.known && drafts.text.trim() === '/help') {
			drafts.text = '';
			commands.refresh();
			commands.show();
			return;
		}
		// `/debug-reveal-token` (hidden, for debugging) shows this session's token in a notice only it sees, unless the server
		// has a command of that name: the text goes, and a reply or files stay.
		if (isDebugRevealToken(drafts.text) && !(snapshot.capabilities.command && commands.serves('debug-reveal-token'))) {
			drafts.text = '';
			client.notify(paneRoom.id, revealTokenNotice(client.revealToken()), 'markdown');
			return;
		}
		// Sending waits as the server asked, files or not (the client holds back any message meanwhile): Send
		// counts down, the draft and its files stay, and nothing goes by itself. A notice put away shows again.
		if (sendWait && sendWait.until > Date.now()) {
			dismissedSendWait = undefined;
			return;
		}
		if (drafts.files.length && uploadWait && uploadWait.until > Date.now()) {
			dismissedUploadWait = undefined;
			return;
		}
		if (drafts.files.length) {
			if (!asked && addMentionedFirst(paneRoom, drafts.text)) return;
			if (editors === undefined && askEditors(paneRoom, drafts.text, added)) return;
			forgetAddMentioned(paneRoom.id);
			// A message goes through the queue, as without files; a command takes them now, as does a first post that joins.
			if (paneRoom.joined && composerAction(drafts.text, queueing()).kind === 'message') queueMessage(true, added, editors, true);
			else void sendFiles(added, editors);
			return;
		}
		if (!drafts.text.trim()) return;
		if (!asked && addMentionedFirst(paneRoom, drafts.text)) return;
		if (editors === undefined && askEditors(paneRoom, drafts.text, added)) return;
		// It goes: the next draft's line starts from the default.
		forgetAddMentioned(paneRoom.id);
		// A message goes through the queue, after anything queued there before it (whom it mentions added already); a
		// command, or a first post that joins, now.
		if (paneRoom.joined && composerAction(drafts.text, queueing()).kind === 'message') {
			queueMessage(true, added, editors, true);
			return;
		}
		const chat = client;
		const draft = drafts.text;
		const roomId = paneRoom.id;
		const reply = drafts.reply;
		const originKey = draftKey(roomId);
		const mentions = [...new Set([...composerMentions, ...added])];
		const dismissed = drafts.dismissed;
		const action = composerAction(draft, { command: snapshot.capabilities.command, rooms: session.canManageRooms, members: !snapshot.memberChangesUnsupported, append: snapshot.capabilities['embed:append'], serves: commands.serves }, mentions);
		if (action.kind === 'live') {
			startLive(chat, paneRoom, reply);
			return;
		}
		// A draft given back keeps the link previews that were removed from it.
		const restore = () => {
			if (drafts.restore(originKey, draft, reply, [], dismissed)) (editor ?? composer)?.focus();
		};
		const options = { ...(reply ? { replyTo: reply } : {}), ...(mentions.length ? { mentions } : {}) };
		if (action.kind === 'message') {
			if (!action.text.trim()) return;
			// The draft goes now; the message once the room is joined, with its link previews: those not yet here get a
			// moment to arrive, while Send spins (`awaitPreviews`).
			const where = paneRoom.parentRoomId === undefined ? 'room' : 'thread';
			const joining = joinFirst(chat, paneRoom);
			const previews = linkPreviews.settle(action.text, dismissed, PREVIEW_WAIT_MS);
			const ready = previews ? awaitPreviews(roomId, previews, joining) : joining;
			const send = () => {
				const embeds = linkPreviews.embeds(action.text, dismissed);
				const since = session.room(roomId)?.timeline.order.at(-1) ?? '0';
				const handle = chat.send(roomId, action.text, 'markdown', { ...options, ...(embeds.length ? { embeds } : {}), ...(editors ? { ext: SHARED_TEXT } : {}) });
				// The connection went before the answer: it's queued, to go again as this same request once it's back.
				const queued = handle.promise.catch((cause: unknown) => {
					if (!lostWithConnection(cause) || !session.you) throw cause;
					drafts.queue(originKey, {
						kind: 'message', id: handle.id, text: action.text, ...(reply ? { reply } : {}), ...(mentions.length ? { mentions } : {}),
						...(dismissed.length ? { dismissed } : {}), ...(editors ? { editors: true } : {}), at: Date.now(), sent: { embeds, since }
					});
					return {};
				});
				// No Sending… meanwhile: a refusal says so, and the draft comes back.
				queued.catch((cause: unknown) => {
					feedback.error(refusedAs(cause, MESSAGE_REFUSED));
					restore();
				});
			};
			if (ready) {
				ready.then(send, (cause: unknown) => {
					feedback.error(cause, `Unable to join the ${where}`);
					restore();
				});
			} else {
				send();
			}
			viewport.pin();
		} else {
			const failed = (cause: unknown) => {
				chat.notify(roomId, cause instanceof Error && cause.message ? cause.message : 'The command failed');
				restore();
			};
			if (action.kind === 'command') {
				chat.command(roomId, draft, options).promise.catch(failed);
				// `/help` lists what the user can use, which may have changed: so may the commands the composer offers.
				if (/^\/help(?:\s|$)/.test(draft)) commands.refresh();
			} else if (action.kind === 'nick') {
				displayName = action.name;
				saveDisplayName(action.name);
				chat.setDisplayName(action.name)?.promise.catch(failed);
			} else if (action.kind === 'join') {
				joinByName(action.room, failed);
			} else if (action.kind === 'leave') {
				const leaving = action.room ?? roomId;
				if (leaving === roomId && activeThread && activeRoom) backToRoom();
				chat.leaveRoom(leaving).promise.catch(failed);
			} else if (action.kind === 'topic') {
				chat.updateRoom(roomId, { description: action.description }).promise.then(() => acknowledgeDescription(roomId), failed);
			} else {
				// `/kick @user` and `/invite @user` as `room_leave`/`room_join` with `user_id` (§4.2.2). A server
				// that answers `unsupported` may still have the command itself (§4.1): it gets the text as typed.
				const change = action.kind === 'kick' ? chat.leaveRoom(roomId, action.user) : chat.joinRoom(roomId, action.user);
				change.promise.catch((cause: Error & { code?: number }) => {
					if (cause.code === UNSUPPORTED) chat.command(roomId, draft, options).promise.catch(failed);
					else failed(cause);
				});
			}
		}
		clearComposer(roomId);
		chat.sendTyping(roomId, false);
		stopTyping();
		(editor ?? composer)?.focus();
	}

	/**
	 * `/live` (capability `embed:append`): the composer types the next message live (`LiveComposer`, loaded on demand,
	 * so the composer costs nothing more until then).
	 */
	function startLive(chat: ChatClient, room: RoomSnapshot, reply: string | undefined): void {
		const key = draftKey(room.id);
		import('$lib/ui/live-composer.svelte').then(({ LiveComposer }) => {
			if (client !== chat || !paneRoom || draftKey(paneRoom.id) !== key) return;
			liveComposer ??= liveLoaded = new LiveComposer({
				client: () => client,
				paneKey: () => (paneRoom ? draftKey(paneRoom.id) : undefined),
				draft: () => ({ text: drafts.text, mentions: composerMentions, reply: drafts.reply }),
				canEdit: () => session.canEdit,
				forget: (forgotten) => drafts.forget(forgotten),
				restore: (restored, text, replyTo) => {
					if (drafts.restore(restored, text, replyTo)) (editor ?? composer)?.focus();
				},
				started: () => {
					stopTyping();
					viewport.pin();
					(editor ?? composer)?.focus();
				},
				error: (cause, fallback) => feedback.error(cause, fallback)
			});
			liveComposer.start(chat, room.id, key, reply, joinFirst(chat, room));
		}, (cause: unknown) => feedback.error(cause, 'Unable to start live typing'));
	}

	/** `/join`: a room you're in opens; another, found by ID or title among those listed, is joined and opens once it arrives. */
	function joinByName(name: string, failed: (cause: unknown) => void): void {
		if (!client) return;
		const wanted = name.toLowerCase();
		// Only a room you've joined just opens: one open to read without joining (picked under Other Rooms) is joined.
		const mine = session.rooms.filter((room) => room.joined);
		const joined = mine.find((room) => room.id === name) ?? mine.find((room) => room.title.toLowerCase() === wanted);
		if (joined) {
			openMentionedRoom(joined.id);
			return;
		}
		const listed = [...(snapshot.directory ?? []), ...Object.values(snapshot.threadDirectory).flat()];
		const target = listed.find((listing) => listing.id === name) ?? listed.find((listing) => listing.title.toLowerCase() === wanted);
		const room = target?.id ?? name;
		pendingJoin = { room, private: false };
		client.joinRoom(room).promise.catch(failed);
	}

	/**
	 * Attaches picked, pasted or recorded files to the open pane's draft
	 * (capability `embed:upload`), to go out when it is sent. Images start
	 * shrinking and losing their metadata right away, to the server's limits
	 * where it states them (`ext:media`); one that can't be readied, or that
	 * the server said it doesn't take, is taken back off with the reason.
	 */
	/**
	 * Readies a file for upload (`prepareUpload`), with the code that loads on demand: a staged file waits for it as it
	 * waits to be readied. Code that couldn't be fetched says so plainly, not in the browser's words for a failed import.
	 */
	async function readyUpload(file: File, limits: MediaTypes | undefined): Promise<Attachment> {
		const prepareUpload = await fileUpload.load().catch(() => {
			throw new Error('The file couldn’t be readied, as part of the app didn’t load: check your connection and attach it again');
		});
		return prepareUpload(file, { limits });
	}

	/** Readies an image for `/avatar` from the composer (`prepareAvatar`), as `readyUpload` readies an attachment. */
	async function readyAvatar(file: File, limits: MediaTypes | undefined): Promise<Attachment> {
		const prepareAvatar = await avatarUpload.load().catch(() => {
			throw new Error('The image couldn’t be readied, as part of the app didn’t load: check your connection and attach it again');
		});
		return prepareAvatar(file, { limits });
	}

	function stageFiles(picked: File[]): void {
		// Staging is local: it goes on whatever the connection, as typing does, and sending waits for it.
		if (session.readOnly || !session.capabilities['embed:upload']) return;
		const limits = serverMedia(session.server).upload;
		const staged = picked.map((file): StagedFile => ({ id: `staged-${++stagedCount}`, file, prepared: readyUpload(file, limits) }));
		// Onto the message being edited, if one is: added to it as it's saved.
		const edit = drafts.edit;
		for (const { id, prepared } of staged) {
			prepared.catch((cause: unknown) => {
				if (edit) edit.files = edit.files.filter((file) => file.id !== id);
				else drafts.unstage(id);
				feedback.error(cause, 'Unable to attach the file');
			});
		}
		if (edit) edit.files = [...edit.files, ...staged];
		else drafts.stage(staged);
		// The draft changed under the ask: Send asks again about what it mentions then.
		editorsAsk = undefined;
		(editor ?? composer)?.focus();
	}

	/**
	 * Sends the draft with its staged files as upload embeds, with whatever is
	 * in the composer as the text; each file is written to the URL the server
	 * hands back, and the message shows it pending until then. A command
	 * takes them as arguments instead (§4.1). A failed send gives the draft
	 * back, files and all.
	 */
	/**
	 * `added`: whom the ask to add who it mentions added, which it mentions besides its chips; `editors`, whether
	 * they may edit its text (`sendMessage`).
	 */
	async function sendFiles(added: readonly string[] = [], editors = false): Promise<void> {
		if (!client || !paneRoom || !canCompose || !session.snapshot.capabilities['embed:upload']) return;
		const chat = client;
		const room = paneRoom;
		const roomId = room.id;
		const originKey = draftKey(roomId);
		const draft = drafts.text;
		const reply = drafts.reply;
		const staged = drafts.files;
		const action = composerAction(draft, { command: snapshot.capabilities.command, rooms: false });
		const command = action.kind === 'command';
		// `/emoji add` takes its image to the server's emoji limits (`ext.media.emoji`), not those it was staged to.
		const media = serverMedia(session.server);
		const limits = attachmentLimits(action, media);
		// `/avatar` takes its image to the avatar limits (`ext.media.avatar`, else the client's own 256 KB), cropped
		// square, as the profile editor sends one: the attachment limits are far larger than a server keeps an avatar.
		const refit = isAvatarCommand(action)
			? staged.map(({ file }) => readyAvatar(file, media.avatar))
			: limits !== media.upload ? staged.map(({ file }) => readyUpload(file, limits)) : undefined;
		const text = action.kind === 'message' ? action.text : draft;
		const mentions = [...new Set([...composerMentions, ...added])];
		const dismissed = drafts.dismissed;
		const embeds = command ? [] : linkPreviews.embeds(text, dismissed);
		const options = { ...(reply ? { replyTo: reply } : {}), ...(mentions.length ? { mentions } : {}), ...(embeds.length ? { embeds } : {}), ...(editors && !command ? { ext: SHARED_TEXT } : {}) };
		clearComposer(roomId);
		chat.sendTyping(roomId, false);
		stopTyping();
		viewport.pin();
		(editor ?? composer)?.focus();
		feedback.pending(staged.length === 1 ? `Uploading ${staged[0].title || staged[0].file.name || 'file'}…` : `Uploading ${staged.length} files…`);
		const { readied, ready: files } = await readiedFiles(staged, refit);
		const kept = staged.filter((_, index) => readied[index].status === 'fulfilled');
		const restore = (back = kept) => {
			if (drafts.restore(originKey, draft, reply, back, dismissed)) (editor ?? composer)?.focus();
		};
		// One `/emoji add` or `/avatar` can't take is handed back with the draft, unsent, with the reason.
		const refused = refit && readied.find((result): result is PromiseRejectedResult => result.status === 'rejected');
		if (refused) {
			feedback.error(refused.reason, 'Unable to attach the file');
			restore(staged);
			return;
		}
		if (client !== chat) {
			restore();
			return;
		}
		if (files.length === 0 && !text.trim()) return;
		const joining = command ? undefined : joinFirst(chat, room);
		// A refused join is not a refused message: it reads as the server said it, as for a message without files.
		let joinFailed = false;
		// A refused send is shown where it fails (`sent`); `uploaded` then fails with it, and says nothing more.
		let sendFailed = false;
		const { sent, uploaded } = joining
			? (() => {
				const posted = joining.then(() => chat.sendFiles(roomId, text, files, 'markdown', options, command), (cause: unknown) => {
					joinFailed = true;
					throw cause;
				});
				return { sent: posted.then(({ sent }) => sent), uploaded: posted.then(({ uploaded }) => uploaded) };
			})()
			: chat.sendFiles(roomId, text, files, 'markdown', options, command);
		sent.catch((cause: unknown) => {
			sendFailed = true;
			if (command) {
				feedback.clear();
				chat.notify(roomId, cause instanceof Error && cause.message ? cause.message : 'The command failed');
			} else {
				feedback.error(joinFailed ? cause : refusedAs(cause, MESSAGE_REFUSED), 'Unable to send the attachment');
			}
			restore();
		});
		// A command's write that fails (a 413 for an avatar past the server's limit) says so too: nothing else ends its
		// Uploading… (§4.8.3: the server only answers the write; for a command, no snapshot follows).
		uploaded.then(() => feedback.clear(), (cause: unknown) => {
			if (sendFailed) return;
			feedback.error(cause, 'Upload failed');
			// `/avatar` did nothing without its file: the draft comes back, to send again. Another command may have
			// done what it does already, so it isn't offered again.
			if (isAvatarCommand(action)) restore();
		});
	}

	// A panel opening or shutting (not a drag, nor the window crossing into or out of the member list's column):
	// before the DOM changes, the timeline takes its final width for the slide.
	let lastTracks: { rooms: number; members: number; wide: boolean } | undefined;
	$effect.pre(() => {
		const tracks = { rooms: roomsTrack, members: membersTrack, wide: memberListWide };
		untrack(() => {
			const before = lastTracks;
			lastTracks = tracks;
			if (!before || !slidesReady || before.wide !== tracks.wide || sidebar.resizing || memberList.resizing) return;
			const change = before.rooms - tracks.rooms + before.members - tracks.members;
			if (change !== 0) viewport.prepareSlide(change);
		});
	});

	function toggleMemberList(): void {
		if (memberListWide) memberList.toggle();
		else memberListOverlay = !memberListOverlay;
	}

	/**
	 * Takes each snapshot as the client emits it, while what's in flight is still pending in it: a private room that
	 * arrives without this page asking for it (`ArrivalWatch`; nor joining it, as `pendingJoin` says) is one someone
	 * else added you to, and gets its banner.
	 */
	function noteArrivals(next: ClientSnapshot): void {
		const arrived = arrivals.next(next).filter((id) => id !== pendingJoin?.room);
		if (arrived.length) keepAdded([...addedRooms.filter((id) => !arrived.includes(id)), ...arrived]);
		// A room someone added you to counts its messages unread from your join, also those said while you were away;
		// being added alerts nothing by itself. Without capability `rooms`, a room appears joined when its first
		// message arrives: nobody added you.
		if (next.capabilities.rooms) for (const id of arrivals.added) if (id !== pendingJoin?.room) unread.addedTo(id);
	}

	/** Keeps the private rooms whose "You were added" banner shows, for this account on this device. */
	function keepAdded(rooms: string[]): void {
		addedRooms = rooms;
		saveAddedRooms(addedAccount, rooms);
	}

	/** Mutes, or unmutes, the room someone added you to (§4.5 `mute` with its `room_id`), from its banner. */
	async function muteAdded(roomId: string, mute: boolean): Promise<void> {
		if (!client) return;
		const chat = client;
		await addedTask.run('saving', () => chat.setMute(mute, roomId), { failed: (cause) => messageOf(cause, mute ? 'Unable to mute' : 'Unable to unmute') });
	}

	/** Mutes the open room or thread, or the room of an open thread (§4.5 `mute` with its `room_id`), for a while or until unmuted, or with `false` unmutes it. */
	function mutePane(until: PausedUntil | false, roomId: string): void {
		if (!client) return;
		client.setMute(until === false ? false : muteFor(until), roomId).catch((cause: unknown) => feedback.error(cause, until === false ? 'Unable to unmute' : 'Unable to mute'));
	}

	/**
	 * Opens a private room this page started or found: at once where it's listed and private, else once its
	 * `room_update` arrives, checked for `private: true` as a room created private is (§4.2.4). `problem` is what
	 * couldn't be done in it, such as someone who couldn't be added.
	 */
	function openPrivateRoom(roomId: string, problem?: string): void {
		arrivals.mine(roomId);
		const room = session.rooms.find((candidate) => candidate.id === roomId);
		if (room?.private) chooseRoom(room);
		else {
			pendingJoin = { room: roomId, private: true };
		}
		if (problem) feedback.error(problem);
	}

	// --- Rooms ---

	function joinRoom(roomId: string): void {
		if (!client) return;
		// Joining is a write where guests only read: they open the room through its history instead.
		if (session.readOnly) {
			openWithoutJoining(roomId);
			return;
		}
		if (!session.reachable) return onceBack('Join');
		pendingJoin = { room: roomId, private: false };
		feedback.track(client.joinRoom(roomId), 'Joining…');
	}

	/**
	 * Opens a listed room or thread without joining it, read through its
	 * history (§4.3): a room picked under Other Rooms (or reached with Alt+↑/↓),
	 * and anything a guest opens on a server whose guests only read. Join in its
	 * header, or posting there (`joinFirst`), joins it.
	 */
	function openWithoutJoining(roomId: string): void {
		if (!client || !client.viewRoom(roomId)) return;
		const room = session.rooms.find((candidate) => candidate.id === roomId);
		if (room?.parentRoomId !== undefined) openDestination(room.parentRoomId, roomId);
		else if (room) chooseRoom(room);
	}

	/**
	 * What the question to leave a thread adds: that it stays listed to join again, unless you're the last one in it,
	 * since some servers drop empty threads. Shared by its header's Leave and its row's.
	 */
	function threadRejoinHint(thread: Parameters<typeof aloneIn>[0]): string {
		return aloneIn(thread, session.you?.user_id) ? '' : 'You can join it again from Other Threads under its room.';
	}

	/** Leaves the open room or thread (capability `rooms`); the server removes it from the list. */
	function leavePane(): void {
		if (!client || !paneRoom) return;
		const leaving = paneRoom;
		// A private room isn't listed to join again: only a member can add you back, and the last to leave ends it.
		// A thread you're the last one in may not be there to join again: some servers drop empty ones.
		const again = leaving.parentRoomId !== undefined ? threadRejoinHint(leaving)
			: !leaving.private ? 'You can join it again from Other Rooms.'
			: othersIn(leaving, session.you?.user_id).length ? 'It’s private: only someone in it can add you back.'
			: 'No one else is in it, so it ends when you leave.';
		if (!session.reachable) return onceBack('Leave');
		if (!confirm(again ? `Leave ${leaving.title}? ${again}` : `Leave ${leaving.title}?`)) return;
		if (activeThread && activeRoom) backToRoom();
		feedback.track(client.leaveRoom(leaving.id), 'Leaving…');
	}

	/**
	 * Leaves a thread from its row in the sidebar, once you say so: the row's door sits where a click on the row, or a
	 * row that moved under the pointer as the list changed, lands by mistake. It only moves down to Other Threads,
	 * where Join brings it back, and the question says so unless you're the last one in it. Its card stays in the room.
	 */
	function leaveThread(thread: string): void {
		if (!client) return;
		const room = session.room(thread);
		const title = room?.title ?? 'this thread';
		const again = room?.parentRoomId !== undefined ? threadRejoinHint(room) : '';
		if (!session.reachable) return onceBack('Leave');
		if (!confirm(again ? `Leave ${title}? ${again}` : `Leave ${title}?`)) return;
		if (activeThread === thread && activeRoom) backToRoom();
		feedback.track(client.leaveRoom(thread), 'Leaving…');
	}

	/** Joins the thread open without joining (capability `rooms`): from then on it delivers live. */
	function joinPane(): void {
		if (!client || !paneRoom || paneRoom.joined) return;
		if (!session.reachable) return onceBack('Join');
		feedback.track(client.joinRoom(paneRoom.id), 'Joining…');
	}

	/** What needs the server there and then, asked while it can't be reached: when it can be, at once, not after a wait. */
	function onceBack(what: string): void {
		feedback.error(onceBackNote(what));
	}

	function onceBackNote(what: string): string {
		return `${what} once ${session.offline ? 'you’re back online' : 'reconnected'}`;
	}

	/**
	 * Posting needs no membership (§4.2.2), but a poster who hasn't joined
	 * doesn't receive the broadcast: a post or a reaction in a room or thread
	 * read without joining joins it first, so it and what follows arrive.
	 */
	function joinFirst(chat: ChatClient, room: RoomSnapshot): Promise<unknown> | undefined {
		if (room.joined || !session.canManageRooms) return undefined;
		return chat.joinRoom(room.id).promise;
	}

	/**
	 * A room mention in a message was clicked: open it. One you haven't joined opens to read without joining, as
	 * picking it under Other Rooms does, when the client can (it's listed, or was seen); else it's joined.
	 */
	function openMentionedRoom(roomId: string): void {
		const room = session.rooms.find((candidate) => candidate.id === roomId);
		if (!room) {
			if (client?.viewRoom(roomId)) openWithoutJoining(roomId);
			else if (session.canManageRooms) joinRoom(roomId);
			return;
		}
		if (room.parentRoomId !== undefined && session.rooms.some((candidate) => candidate.id === room.parentRoomId)) openDestination(room.parentRoomId, room.id);
		else chooseRoom(room);
	}

	function clearComposer(roomId: string): void {
		drafts.clear(draftKey(roomId));
	}

	async function beginReply(event: MessageRecord): Promise<void> {
		// Not connected, a reply is drafted, and queued as any message is.
		if (!(canCompose || canQueue) || event.deleted || !(await leaveEdit())) return;
		drafts.setReply(event.message_id);
		(editor ?? composer)?.focus();
	}

	function cancelReply(): void {
		drafts.setReply(undefined);
		(editor ?? composer)?.focus();
	}

	/**
	 * A message by ID in any room: a reply target (`reply_to` may cross rooms,
	 * such as a thread's first reply to the message it was started from).
	 * Visible rooms' timelines first, so this follows every snapshot; then
	 * anything else the client has stored.
	 */
	function resolveMessage(id: string): MessageRecord | undefined {
		return findMessage(session.rooms, id) ?? client?.message(id);
	}

	/**
	 * Follows a reply's quote of a message that isn't loaded: loads back to it (`Quotes.find`, under the job bar),
	 * keeping your place in the pane, then goes to it. Not once you have gone to another room or thread meanwhile: it
	 * stops, and takes you nowhere.
	 */
	async function findQuoted(id: string, replyId: string): Promise<boolean> {
		const reply = resolveMessage(replyId);
		const chat = client;
		const room = activeRoom?.id;
		const thread = activeThread;
		const still = () => client === chat && activeRoom?.id === room && activeThread === thread;
		if (!reply || !chat) return false;
		return (await quotes.find(reply, id, { still })) && still() && jumpToMessage(id);
	}

	/** The message a link to this server names (Appendix A.4), for its card: where it is loaded here. Nothing is fetched to draw a card. */
	function linkedMessage(link: ApronLink): MessageRecord | undefined {
		return link.message ? resolveMessage(link.message) : undefined;
	}

	/** The rooms and threads listed to join, by `room_id`, for links' cards: made once per snapshot, not per link. */
	const listedRooms = $derived(new Map([...(session.directory ?? []), ...Object.values(session.threadDirectory).flat()].map((listing) => [listing.id, listing])));

	/** The room or thread a link to this server names, likewise: one joined, opened or listed here. */
	function linkedRoom(link: ApronLink): LinkedRoom | undefined {
		return link.room ? linkedRoomIn(session.rooms, listedRooms, link.room) : undefined;
	}

	function replyPreview(id: string): { name?: string; text: string; avatar?: MediaSrc; hue?: number; origin?: TextOrigin } {
		const target = quotes.resolve(id);
		if (!target) return { text: quotes.lookingUp(id) ? 'Loading…' : 'Message not loaded' };
		if (target.deleted) return { text: 'Message deleted' };
		const origin = directory.remoteOn ? directory.textOrigin(target.from, mentionsOf(target)) : undefined;
		const hue = hueOf(directory.person(target.from)?.user_id);
		return { name: senderName(target), text: messageSnippet(target), avatar: directory.avatar(target.from), ...(hue !== undefined ? { hue } : {}), ...(origin ? { origin } : {}) };
	}

	/**
	 * A message's reaction chips, from the timeline of the room it lives in: that room on its own (`session.room`), so
	 * a message drawn on screen isn't worked out again with each change in another room.
	 */
	function reactionsFor(event: MessageRecord): ReactionChip[] {
		const room = session.room(event.room_id);
		const summaries = room?.timeline.reactions[event.message_id];
		// Your reactions queued or going, as they will be, dimmed.
		const queued = pending.marks(event.message_id).findLast((item) => item.action.kind === 'reactions' && item.state !== 'failed')?.action as QueuedReactions | undefined;
		const you = session.you;
		const made = reactionChips(queued && you ? withOwnReactions(summaries, you, queued.emojis) : summaries, you?.user_id, event.deleted === true, (user) => directory.label(user), directory.emojiImage);
		// The sender's suggestions (ext:suggest_reactions), where you can react.
		const chips = session.canReact ? withSuggestions(made, suggestedReactions(event, you?.user_id, (id) => directory.isMe(id)), directory.emojiImage) : made;
		if (!queued) return chips;
		const { added, removed } = reactionDelta(queued);
		const changed = new Set([...added, ...removed]);
		return chips.map((chip) => (changed.has(chip.emoji) ? { ...chip, pending: true } : chip));
	}

	/** Whether `item` is going now, connected, its answer not back: its mark is the sending one. */
	const going = (item: IndexedItem) => item.state === 'waiting' && session.ready && outbox.sending.has(item.action.id);
	function markOf(item: IndexedItem): PendingMark {
		const now = going(item);
		return { id: item.action.id, state: now ? 'sending' : item.state, label: pendingLabel(item, now) };
	}
	/** `items` as marks, `was` itself while each still reads the same (`PendingIndex` keeps the items the same while they are). */
	const stillMarks = (was: readonly PendingMark[] | undefined, items: readonly IndexedItem[]) => was?.every((mark, at) => (mark.state === 'sending') === going(items[at]));
	/** A row's pending items as its marks: the same array while they read the same. */
	const markLists = new WeakMap<readonly IndexedItem[], readonly PendingMark[]>();
	function marksOf(items: readonly IndexedItem[]): readonly PendingMark[] | undefined {
		let marks = markLists.get(items);
		if (!marks || !stillMarks(marks, items)) markLists.set(items, (marks = items.map(markOf)));
		return marks.length ? marks : undefined;
	}

	/**
	 * A message as it will be once your edit or delete of it goes: the record the row draws, the same object while the
	 * change is the same. The store keeps only what the server sent.
	 */
	const changedRecords = new WeakMap<MessageRecord, { action: QueuedAction; record: MessageRecord }>();
	function shownRecord(event: MessageRecord): MessageRecord {
		const items = pending.marks(event.message_id);
		if (!items.length || event.deleted) return event;
		const change = items.findLast((item) => item.action.kind === 'edit' || item.action.kind === 'delete')?.action as QueuedEdit | QueuedDelete | undefined;
		if (!change) return event;
		const was = changedRecords.get(event);
		if (was?.action === change) return was.record;
		const record: MessageRecord = change.kind === 'delete' ? { ...event, deleted: true } : { ...event, body: { ...event.body, text: change.text, ...(change.mentions ? { mentions: change.mentions } : {}) } };
		changedRecords.set(event, { action: change, record });
		return record;
	}

	/** The open pane's unsent messages, after its timeline. */
	const NO_TAIL: readonly IndexedItem[] = [];
	/**
	 * Each message that landed in place of an unsent row, by `message_id`: the key of that row (`unsentKey`), which it
	 * keeps, so the row drawn as you sent it is the one the message is drawn in, not drawn again. `landedFrom` is the
	 * other way round: which message holds an unsent row's key, given back if that row shows again (it failed after
	 * all, its copy still in the timeline), so no two rows are drawn by one key.
	 */
	const landedAs = new Map<string, string>();
	const landedFrom = new Map<string, string>();
	const unsentKey = (item: IndexedItem) => `unsent:${item.action.id}`;
	let paneTail = $derived.by(() => {
		if (!paneRoom) return NO_TAIL;
		const tail = pending.tail(draftKey(paneRoom.id));
		// One gone whose own copy came before its answer shows once, in the timeline, in its row: read only while one's in flight.
		const claims = tail.some(inFlight) ? tailClaims(tail, paneRoom.timeline, session.you?.user_id) : undefined;
		for (const item of tail) {
			const key = unsentKey(item);
			const claimed = claims?.get(item);
			const holder = landedFrom.get(key);
			if (holder !== undefined && holder !== claimed) {
				landedAs.delete(holder);
				landedFrom.delete(key);
			}
			if (claimed !== undefined) {
				landedAs.set(claimed, key);
				landedFrom.set(key, claimed);
			}
		}
		return claims?.size ? tail.filter((item) => !claims.has(item)) : tail;
	});
	/**
	 * An unsent message as an item of the timeline, after it, grouped as the timeline will group it once it lands: the
	 * same object while it is.
	 */
	type UnsentItem = { kind: 'unsent'; key: string; item: IndexedItem; grouped: boolean };
	const unsentItems = new WeakMap<IndexedItem, UnsentItem>();
	function unsentItem(item: IndexedItem, grouped: boolean): UnsentItem {
		let unsent = unsentItems.get(item);
		if (unsent?.grouped !== grouped) unsentItems.set(item, (unsent = { kind: 'unsent', key: unsentKey(item), item, grouped }));
		return unsent;
	}
	/** A day's divider before an unsent message, by its key: the same object for the same day and label. */
	const unsentDays = new Map<string, TimelineItem>();
	/**
	 * What the timeline draws: its items, then the unsent messages, as the timeline will draw each once it lands (the
	 * same key, so the same row): after its day's divider where it's the first of a day, grouped by what comes before
	 * it as `buildRoomTimeline` groups (`isGrouped` with a message just before it, at the time it was sent; never after
	 * anything else), and before the cards of threads with no place among the messages, which stay last.
	 */
	let paneItems = $derived.by((): readonly (TimelineItem | UnsentItem)[] => {
		// The tail first: claiming notes the keys the timeline's messages are drawn by (`landedAs`).
		const tail = paneTail;
		if (!tail.length) return shownTimeline;
		let end = shownTimeline.length;
		const placeless = (item: TimelineItem) => item.kind === 'thread' && item.entry.anchor === undefined;
		while (end > 0 && placeless(shownTimeline[end - 1])) end--;
		let lastDay = shownTimeline.findLast((item) => item.kind === 'date')?.key;
		// A day the list has a divider for already: one sent on it now comes after a later day (queued overnight, or
		// left failed), so it goes on under the last day, as it will land, with no divider of its own, which would be
		// a second with the same key.
		const days = new Set<string>();
		for (const item of shownTimeline) if (item.kind === 'date') days.add(item.key);
		const items: (TimelineItem | UnsentItem)[] = shownTimeline.slice(0, end);
		for (const item of tail) {
			const day = dayKeyOf(String(item.action.at));
			const dayKey = day ? `date:${day}` : undefined;
			if (dayKey && dayKey !== lastDay && !days.has(dayKey)) {
				lastDay = dayKey;
				days.add(dayKey);
				const label = dayLabelOf(String(item.action.at));
				let divider = unsentDays.get(dayKey);
				if (divider?.kind !== 'date' || divider.label !== label) unsentDays.set(dayKey, (divider = { kind: 'date', key: dayKey, label }));
				items.push(divider);
			}
			// Grouped only on its own day: under a later one it heads a group of its own, whatever came just before.
			const before = dayKey === undefined || dayKey === lastDay ? items.at(-1) : undefined;
			const grouped = before?.kind === 'message'
				? isGrouped(before.event, tailRecord(item), item.action.at)
				: before?.kind === 'unsent' && isGrouped(tailRecord(before.item), tailRecord(item), item.action.at, before.item.action.at);
			items.push(unsentItem(item, grouped));
		}
		return end < shownTimeline.length ? [...items, ...shownTimeline.slice(end)] : items;
	});
	/** The unsent messages alone, as `paneItems` has them: what shows while the timeline can't. */
	const NO_UNSENT: readonly UnsentItem[] = [];
	let heldTail = $derived(paneTail.length ? paneItems.filter((item): item is UnsentItem => item.kind === 'unsent') : NO_UNSENT);
	/**
	 * The timeline can't show its messages yet: none here and it can't load offline, or loading (not connected, nothing
	 * loads: what is here shows as it is).
	 */
	let timelineHeld = $derived((messages.length === 0 && session.readingLocally && !paneRoom?.loaded) || ((messages.length === 0 || paneHeldBack) && paneCatchingUp && !session.readingLocally));
	/** The key a timeline item is drawn by: a message landed in place of an unsent row, that row's. */
	const itemKey = (item: TimelineItem | UnsentItem) => (item.kind === 'message' ? (landedAs.get(item.key) ?? item.key) : item.key);
	/** A tail row asks nothing of the server: its menu does what can be done with it. */
	const TAIL_CAPS: MessageCaps = { reply: false, edit: false, startThread: false, select: false, removeReply: false, react: false, link: false };
	const NO_CHIPS: ReactionChip[] = [];
	const tailRecords = new WeakMap<QueuedAction, MessageRecord>();
	/** The upload embed an unsent message's file shows as, until it's posted. */
	function queuedEmbedId(file: QueuedFile): string {
		return `queued:${file.key}`;
	}
	/**
	 * What each queued message's files show as, from this device, by the upload embed each is (`queuedEmbedId` while it's
	 * unsent; posted, its pending embed's, until written): an image as itself. Made as each is queued, and let go as it
	 * goes. Under the client's own (`shownUploads`), which shows it as it's written.
	 */
	let queuedUploads = $state.raw<Record<string, UploadState>>({});
	$effect(() => {
		const files = [...drafts.allQueued.values()].flat().flatMap((action) => (action.kind === 'message' || action.kind === 'edit' ? (action.files ?? []).map((file, index) => ({ file, posted: action.posted?.embeds[index] })) : []));
		untrack(() => showQueuedFiles(files));
	});
	function showQueuedFiles(files: readonly { file: QueuedFile; posted?: string }[]): void {
		const shown = files.flatMap(({ file, posted }) => [[queuedEmbedId(file), file] as const, ...(posted ? [[posted, file] as const] : [])]);
		const ids = new Set(shown.map(([id]) => id));
		const kept = Object.entries(queuedUploads).filter(([id]) => ids.has(id));
		const added = shown.filter(([id]) => !(id in queuedUploads));
		if (kept.length !== Object.keys(queuedUploads).length || added.length) {
			queuedUploads = Object.fromEntries([...kept, ...added.map(([id, file]) => [id, { name: file.title, ...(file.width && file.height ? { width: file.width, height: file.height } : {}) }] as const)]);
		}
		const images = added.filter(([, file]) => file.type.startsWith('image/'));
		if (!images.length) return;
		void queuedFiles.load().then(async (loaded) => {
			for (const [id, file] of images) {
				const preview = await loaded.previewOf(file);
				const was = queuedUploads[id];
				if (preview && was && !was.preview) queuedUploads = { ...queuedUploads, [id]: { ...was, preview } };
			}
		}, () => undefined);
	}
	/**
	 * Uploads as rows show them: the client's, over what this device shows of queued files (`queuedUploads`), but for
	 * a write that failed: its message goes again, or waits for you, as its mark says, the file shown meanwhile.
	 */
	let shownUploads = $derived.by(() => {
		const queued = Object.entries(queuedUploads);
		const uploads = session.uploads;
		return queued.length ? { ...uploads, ...Object.fromEntries(queued.filter(([id]) => !uploads[id] || uploads[id].failed)) } : uploads;
	});
	const itemMarks = new WeakMap<IndexedItem, readonly PendingMark[]>();
	const tailViews = new WeakMap<MessageView, MessageView>();
	/**
	 * An unsent message's row, after the timeline: as yours will read once it's there, without a time (it has none yet),
	 * dimmed with its mark from the first. Not a message of the timeline: it has no `message_id`, so nothing reads it as
	 * read, focused or linked. Once it lands, the same row draws the message (`itemKey`), as tall without its time as with.
	 */
	/** An unsent message's record, as it will be: the same object while it is. */
	function tailRecord(item: IndexedItem): MessageRecord {
		const action = item.action as QueuedMessage;
		let record = tailRecords.get(action);
		if (!record) {
			// Its files as uploads still to write, each shown from this device (`shownUploads`).
			const embeds = [...(action.sent?.embeds ?? []), ...(action.files ?? []).map((file): Embed => ({ kind: 'upload', embed_id: queuedEmbedId(file), title: file.title }))];
			record = {
				message_id: `pending:${action.id}`, log_id: `pending:${action.id}`, room_id: item.roomId, from: session.you ?? { user_id: '' },
				body: { text: action.text, format: 'markdown', ...(action.mentions ? { mentions: action.mentions } : {}), ...(embeds.length ? { embeds } : {}) },
				...(action.reply ? { reply_to: { message_id: action.reply } } : {})
			};
			tailRecords.set(action, record);
		}
		return record;
	}
	function tailView({ item, grouped }: UnsentItem): MessageView {
		const record = tailRecord(item);
		let marks = itemMarks.get(item);
		if (!marks || !stillMarks(marks, [item])) itemMarks.set(item, (marks = [markOf(item)]));
		const view = messageView(record, { grouped, reactions: NO_CHIPS, mention: false, pinged: false, highlighted: false, selecting: false, selected: false, editing: false, caps: TAIL_CAPS, pending: marks, unconfirmed: true }, messageContext);
		let shown = tailViews.get(view);
		if (!shown) {
			const { id: _id, timestamp: _timestamp, time: _time, ...rest } = view;
			tailViews.set(view, (shown = rest));
		}
		return shown;
	}

	/** A pending mark's menu, beside it, for the row whose marks they are (`ids`): a sheet lists them all. */
	function openPendingMenu(id: string, anchor: HTMLElement, ids: () => readonly string[]): void {
		pendingMenu.toggle({
			anchor, id,
			sections: (all) => (all ? ids() : [id]).flatMap((each) => {
				const item = pending.item(each);
				if (!item) return [];
				return [{ id: each, ...menuOf(item, session.ready, outbox.sending) }];
			}),
			choose: (each, command) => pendingCommand(each, command)
		});
	}

	/** Does what a pending mark's menu was asked. */
	function pendingCommand(id: string, command: PendingCommand): void {
		const item = pending.item(id);
		if (!item) return;
		const { key, action } = item;
		switch (command) {
			case 'retry':
				retryQueued(key, id);
				return;
			case 'retry-now':
				outbox.retryNow(key);
				return;
			case 'discard':
				discardQueued(key, id);
				return;
			case 'edit':
				if (action.kind === 'message') {
					void editQueued(key, id);
				} else if (action.kind === 'edit') void startEdit(action.target);
		}
	}

	/** The emoji you reacted with last, latest first: read the first time a row's toolbar asks for its quick reactions. */
	let recentReactions: string[] | undefined;
	/** The toolbar's quick reactions from them, made again only once they change: every row asks as the pointer reaches it. */
	let quickList: readonly string[] | undefined;

	function react(event: MessageRecord, emoji: string): void {
		if (!client || !session.canReact || event.deleted) return;
		// Adding one (not taking yours away) makes it your latest, first among the toolbar's quick reactions.
		if (!reactedWith(reactionsFor(event), emoji)) {
			saveRecentReactions((recentReactions = rememberReaction(recentReactions ?? loadRecentReactions(), emoji)));
			quickList = undefined;
		}
		// From what's queued for it, if anything is: what it will be once that goes.
		const was = client.ownReactions(event.message_id);
		const current = queuedReactions(drafts.queuedIn(draftKey(event.room_id)), event.message_id) ?? was;
		change(event.room_id, { kind: 'reactions', id: makeRequestId('reactions'), at: Date.now(), target: event.message_id, emojis: toggledReaction(current, emoji), was, about: aboutMessage(event), ...joinsFor(event.room_id) });
	}

	/** A reaction made now in `roomId` joins it before it goes when you're reading it without joining (`sendQueued`). */
	function joinsFor(roomId: string): { join?: true } {
		return session.room(roomId)?.joined === false ? { join: true } : {};
	}

	// --- Message rows ---

	/** The test ids interop finds a message's parts by. */
	/** The embeds an editor of someone else's shared text sees: none, since only the text is theirs to change. */
	const NO_EMBEDS: Embed[] = [];
	const MESSAGE_TESTIDS: MessageTestids = { handle: 'sender-handle', reply: 'reply-reference', reactions: 'reactions', chip: 'reaction-chip', select: 'select-message', writing: 'message-writing', edited: 'message-edited', waiting: 'message-waiting', receipts: 'read-receipts', pending: 'pending-mark' };

	/** What every row reads from, each field only where a row needs it. */
	const messageContext: MessageContext = {
		resolve: (id) => quotes.resolve(id),
		unresolved: (event, id) => quotes.state(event, id),
		linked: linkedMessage,
		linkedRoom,
		get server() {
			return client?.url;
		},
		get uploads() {
			return shownUploads;
		},
		get editors() {
			return session.editors;
		}
	};

	/** The record a row shows: the open pane's, else wherever it is. */
	function rowEvent(view: MessageView): MessageRecord | undefined {
		return view.id ? (paneRoom?.timeline.events[view.id] ?? resolveMessage(view.id)) : undefined;
	}

	/** Runs `action` on the row's record, if it is still there. */
	function onRow(action: (event: MessageRecord) => void): (view: MessageView) => void {
		return (view) => {
			const event = rowEvent(view);
			if (event) action(event);
		};
	}

	/** The picker the React action opened last, and on which message: it's open for that row while it is the open one. */
	let reactPick: { id: string; request: EmojiPickerRequest } | undefined;
	/**
	 * A row on show has its React picker open: the timeline's `ap-timeline-picking`, so the other rows don't take the
	 * hover look meanwhile. A class rather than `:has()` on the timeline, which the browser re-checks over every row
	 * on each hover change (each step of a wheel scroll under the pointer).
	 */
	let pickingRow = $derived(emojiPicker.current !== undefined && emojiPicker.current === reactPick?.request && shownTimeline.some((item) => item.kind === 'message' && item.event.message_id === reactPick?.id));

	/** One set of handlers for every row; each finds its message by the row's id. */
	const messageHandlers: MessageHandlers = {
		pending: (view, id, anchor) => openPendingMenu(id, anchor, () => (view.id ? pending.marks(view.id).map((item) => item.action.id) : [id])),
		reply: onRow(beginReply),
		react: (view, emoji) => onRow((event) => react(event, emoji))(view),
		// React opens the full picker; a pick toggles that reaction, as a chip does.
		pick: (view, anchor) => onRow((event) => {
			const request: EmojiPickerRequest = { anchor, onpick: (emoji) => react(event, emoji), caption: { lead: `React to ${view.sender.name}`, text: messageSnippet(event) } };
			reactPick = { id: event.message_id, request };
			emojiPicker.toggle(request);
		})(view),
		picking: (view) => emojiPicker.current !== undefined && emojiPicker.current === reactPick?.request && reactPick.id === view.id,
		pickAnchor: emojiAnchor,
		quick: () => (quickList ??= quickReactions((recentReactions ??= loadRecentReactions()))),
		// Who reacted, read from the current chips, so the open list follows changes.
		reactors: (view, emoji, anchor) => showReactors(anchor, emoji, () => {
			const event = rowEvent(view);
			return event ? reactionsFor(event) : [];
		}),
		edit: onRow((event) => void startEdit(event.message_id)),
		delete: onRow(deleteMessage),
		startThread: onRow(startThread),
		copyLink: async (view) => {
			const event = rowEvent(view);
			return event ? copyMessageLink(event) : false;
		},
		// The text as written, Markdown and all; on touch, whose rows take no text selection, the only way to copy it.
		copyText: async (view) => {
			const text = rowEvent(view) ? textOf(rowEvent(view)!) : '';
			if (!text) return false;
			try {
				await navigator.clipboard.writeText(text);
				return true;
			} catch {
				feedback.error('Unable to copy the text');
				return false;
			}
		},
		select: (view, range) => {
			if (view.id) selection.toggle(view.id, selectableOrder, range);
		},
		beginSelect: onRow(beginSelect),
		removeReply: onRow(removeReply),
		removeEmbed: (view, props) => {
			const embed = sourceEmbed(props);
			if (embed) onRow((event) => removeEmbed(event, embed))(view);
		},
		openRoom: openMentionedRoom,
		// A user mention, or the sender's name or avatar, opens their profile card.
		openProfile: openProfileFrom,
		jump: jumpToMessage,
		code: decorateCode,
		toggleTask: (view, line, checked) => {
			if (!client || !session.canEdit || !view.id) return false;
			const handle = client.toggleTask(view.id, line, checked);
			if (!handle) return false;
			feedback.track(handle, 'Saving edit…', undefined, EDIT_REFUSED);
			return handle.promise.then(() => true, () => false);
		}
	};

	// --- Reading ---

	/** Where a message shows: a thread's messages in the thread, a room's own in the room. */
	function destinationOf(target: MessageRecord): { room: string; thread?: string } | undefined {
		const rooms = session.rooms;
		const home = rooms.find((room) => room.id === target.room_id);
		if (!home) return undefined;
		if (home.parentRoomId !== undefined && rooms.some((room) => room.id === home.parentRoomId)) return { room: home.parentRoomId, thread: home.id };
		return { room: home.id };
	}

	/**
	 * Scrolls the timeline to a message and highlights it for a moment, first
	 * opening the room or thread it lives in (and loading a thread's history),
	 * then paging back to it if it's from before what is loaded, such as the
	 * quoted message of a reply found in what this device kept. A reply's quote
	 * (`from`) that isn't found here is looked for (`findQuoted`).
	 */
	async function jumpToMessage(id: string, from?: MessageView, focus = true): Promise<boolean> {
		const target = quotes.resolve(id);
		if (!target && from?.id) return findQuoted(id, from.id);
		const destination = target ? destinationOf(target) : undefined;
		if (!destination) return false;
		const opening = destination.room !== activeRoom?.id || destination.thread !== activeThread;
		if (opening) openDestination(destination.room, destination.thread);
		const paneId = destination.thread ?? destination.room;
		if (!session.room(paneId)?.timeline.events[id]) {
			const isOpen = () => activeRoom?.id === destination.room && activeThread === destination.thread;
			// A thread opened for it loads first: its newest page may hold it.
			await until(() => Boolean(session.room(paneId)?.loaded) || !isOpen(), JUMP_WAIT_MS);
			// Loaded back to it (a quote followed twice joins the load under way). Stopped short (Cancel, the
			// retention): not to wait for a row that isn't coming. Otherwise (a room being rebuilt has nothing older to
			// page), its row may still come, as the viewport waits for.
			const ended = await loadBackTo(paneId, id, isOpen);
			if (ended !== 'found' && reachesBefore(session.room(paneId), id)) return false;
		}
		const node = await viewport.jumpTo(id, opening);
		if (!node) return false;
		if (focus) node.focus({ preventScroll: true });
		highlightedId = id;
		if (highlightTimer) clearTimeout(highlightTimer);
		highlightTimer = setTimeout(() => (highlightedId = undefined), 1600);
		return true;
	}

	/**
	 * A sidebar row's pending count: to the oldest there that couldn't send, in the order they were done, and its menu.
	 * A message is at the end of its pane, after the timeline; a change, on its message, its thread opened for it.
	 */
	async function jumpToPending(roomId: string): Promise<void> {
		const item = pending.oldest(roomId);
		if (!item) return;
		const { action } = item;
		const parent = session.room(item.roomId)?.parentRoomId;
		if (action.kind === 'message') {
			openDestination(parent ?? item.roomId, parent ? item.roomId : undefined);
			await tick();
			viewport.jumpToLatest();
		} else if (!(await jumpToMessage(action.target))) return;
		await tick();
		const mark = document.querySelector<HTMLElement>(`[data-pending-id="${CSS.escape(action.id)}"]`);
		if (mark) openPendingMenu(action.id, mark, () => ('target' in action ? pending.marks(action.target).map((each) => each.action.id) : [action.id]));
	}

	/** Takes you to the oldest mention that arrived while you were reading back. */
	function jumpToMention(): void {
		const target = mentions.takeUnseen();
		if (target) void jumpToMessage(target);
		else viewport.jumpToLatest();
	}

	// --- The keyboard among the messages (lib/ui/message-focus.ts) ---

	/**
	 * Puts the keyboard on a message's row, in view, its toolbar showing as on hover: the least scroll that shows it
	 * whole, or for one taller than the pane (a picture or two), its top, where its sender and toolbar are.
	 */
	function focusMessage(row: HTMLElement): void {
		row.focus({ preventScroll: true });
		const list = viewport.messageScroll;
		row.scrollIntoView({ block: list && row.offsetHeight > list.clientHeight ? 'start' : 'nearest' });
	}

	/**
	 * A transient notice's ×: it goes for the rest of the session. A keyboard that was on it goes to the composer
	 * rather than the page; a tap leaves focus be, so a phone's keyboard doesn't open.
	 */
	function dismissNotice(notice: Notice): void {
		const active = document.activeElement;
		const keyboard = active instanceof HTMLElement && active.matches(':focus-visible') && active.closest('.ap-notice');
		client?.dismissNotice(notice.room_id, notice.key);
		if (keyboard) (editor ?? composer)?.focus();
	}

	/** ↑ in the empty composer: the keyboard goes to the newest message. False with none to go to. */
	function focusNewestMessage(): boolean {
		const list = viewport.messageScroll;
		const newest = list && messageRows(list).at(-1);
		if (!newest) return false;
		focusMessage(newest);
		return true;
	}

	/**
	 * By pane (its draft key), the message Ctrl/⌘+↑ last put in its draft, and that text as the field holds it: while the
	 * draft is still that, Ctrl/⌘+↑ and ↓ go on to the one before or after it. Not state, only a memo; sending forgets it.
	 */
	const recalled = new Map<string, { id: string; text: string }>();

	/**
	 * Ctrl/⌘+↑ in the empty composer: your last message here, sent or still waiting to go, in the draft to send again or
	 * change first; again, the one before it, and Ctrl/⌘+↓ back toward the newest, then the empty draft. False leaves the
	 * key to the field: a draft typed, or nothing of yours to bring back.
	 */
	function recallSent(older: boolean): boolean {
		const room = paneRoom;
		if (!room) return false;
		const pane = draftKey(room.id);
		const memo = recalled.get(pane);
		const from = memo && memo.text === drafts.text ? memo.id : undefined;
		if (from === undefined && (drafts.text || !older)) return false;
		const next = sentBefore(yourSent(room.timeline, session.you, drafts.queuedIn(pane)), from, older);
		if (!next) {
			if (from === undefined) return false;
			// Past the newest: the draft is empty again. Past the oldest: the key does nothing, rather than move the caret.
			if (!older) {
				drafts.text = '';
				recalled.delete(pane);
			}
			return true;
		}
		// Sent as text, a message starting with `/` was typed with `//` where commands are on (`composerAction`): so again.
		drafts.text = session.capabilities.command && next.text.startsWith('/') ? `/${next.text}` : next.text;
		recalled.set(pane, { id: next.id, text: drafts.text });
		// The field may write the text as it shows it (its chips): what it holds then is what counts as unchanged.
		void tick().then(() => {
			const now = recalled.get(pane);
			if (now?.id === next.id && drafts.current === pane) now.text = drafts.text;
			composer?.focus(true);
		});
		return true;
	}

	/** How many rows fill the pane, for Page Up and Page Down (a measure taken only on the key). */
	function rowsPerPage(rows: HTMLElement[]): number {
		const pane = viewport.messageScroll?.getBoundingClientRect();
		if (!pane) return 1;
		return rows.filter((row) => {
			const box = row.getBoundingClientRect();
			return box.bottom > pane.top && box.top < pane.bottom;
		}).length - 1;
	}

	/** The last item of the timeline the keyboard was on, where Tab from outside comes back to; not state, only a memo. */
	let lastItem: HTMLElement | undefined;
	/** The latest key was Tab: a focus arriving in the timeline is Tab's, not a click's. */
	let tabbing = false;
	/** Where Shift+↑ ↓ began, which the selection runs from (Selection.extend). */
	let selectAnchor: string | undefined;

	/**
	 * Tab into the timeline (from the header, or Shift+Tab from the composer) lands on the item the keyboard was last on,
	 * else the newest message, rather than on the first or last of its links: the timeline is a single Tab stop.
	 */
	function timelineFocusin(event: FocusEvent): void {
		noteGreyedMention(event);
		const target = event.target;
		const list = viewport.messageScroll;
		if (!(target instanceof HTMLElement) || !list) return;
		if (isTimelineItem(list, target)) lastItem = target;
		const from = event.relatedTarget;
		if (!tabbing || (from instanceof Node && list.contains(from)) || target.closest('[data-testid="message-editor"]')) return;
		if (lastItem === target) return;
		const back = lastItem?.isConnected && list.contains(lastItem) ? lastItem : messageRows(list).at(-1);
		if (back && back !== target) focusMessage(back);
	}

	/**
	 * Shift+↑ or Shift+↓ on a message: select mode picks from where the run began to the message the keyboard moves to,
	 * the way a shift-click fills a range; stepping back gives them up again.
	 */
	function extendSelection(row: HTMLElement, step: 'previous' | 'next'): void {
		const list = viewport.messageScroll;
		if (!list || !paneRoom) return;
		const items = timelineItems(list);
		let next: HTMLElement | undefined = row;
		do next = stepMessage(items, next, step);
		while (next && !isMessageRow(next));
		const here = messages.find((event) => event.message_id === row.dataset.messageId);
		const there = next && messages.find((event) => event.message_id === next!.dataset.messageId);
		if (!here || !canSelect(here) || !next || !there || !canSelect(there)) return;
		if (!selection.active) {
			beginSelect(here);
			selectAnchor = here.message_id;
		} else if (!selectAnchor || !selection.current?.ids.includes(selectAnchor)) {
			// Select mode begun otherwise (`x`, a click): the run starts here.
			selectAnchor = here.message_id;
		}
		selection.extend(selectAnchor ?? here.message_id, there.message_id, selectableOrder);
		focusMessage(next);
	}

	/**
	 * Keys in the timeline (where text is written, the keys are the field's):
	 * - Tab and Shift+Tab go past it, a single stop.
	 * - On an item (a message, a notice, a thread's card): ↑ ↓, Home End and Page Up Page Down move to another, ↑ at the
	 *   oldest drawing or loading older ones as scrolling back does, ↓ at the newest going back to the composer, as
	 *   Escape does. Shift+↑ ↓ on a message select from there.
	 * - On a message: Enter goes into its toolbar, → into its links and buttons, where ← → go through them and Escape
	 *   back to the row. `x`, `r` and `e` are the row's own (Message.svelte).
	 */
	async function timelineKey(event: KeyboardEvent): Promise<void> {
		const target = event.target;
		const list = viewport.messageScroll;
		if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || !(target instanceof HTMLElement) || !list) return;
		if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-testid="message-editor"]')) return;
		if (event.key === 'Tab') {
			const out = tabbableOutside(list, !event.shiftKey);
			if (!out) return;
			event.preventDefault();
			out.focus();
			return;
		}
		const row = articleOf(target);
		// In a message's links and buttons.
		if (row && target !== row) {
			if (event.key === 'Escape') {
				event.preventDefault();
				row.focus();
			} else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.shiftKey) {
				event.preventDefault();
				const controls = rowControls(row);
				const at = controls.indexOf(target);
				const to = event.key === 'ArrowRight' ? controls[at + 1] : at <= 0 ? row : controls[at - 1];
				to?.focus();
			}
			return;
		}
		if (!isTimelineItem(list, target)) return;
		if (event.key === 'Escape') {
			// In select mode Escape ends it (windowKeydown); the composer is the selection bar then.
			if (selection.active) return;
			event.preventDefault();
			// Back to the composer; without one (a guest who only reads), off the messages.
			if (composer) composer.focus();
			else target.blur();
			return;
		}
		if (row && event.key === 'ArrowRight' && !event.shiftKey) {
			const first = rowControls(row)[0];
			if (!first) return;
			event.preventDefault();
			first.focus();
			return;
		}
		if (row && event.key === 'Enter') {
			if (selection.active) return;
			const action = row.querySelector<HTMLElement>('.ap-msg-actions button');
			if (!action) return;
			event.preventDefault();
			action.focus();
			return;
		}
		const step = MESSAGE_STEPS[event.key];
		if (!step) return;
		if (event.shiftKey) {
			if (!isMessageRow(target) || (step !== 'previous' && step !== 'next')) return;
			event.preventDefault();
			extendSelection(target, step);
			return;
		}
		event.preventDefault();
		const items = timelineItems(list);
		const next = stepMessage(items, target, step, step === 'pageUp' || step === 'pageDown' ? rowsPerPage(items) : 1);
		if (next) {
			focusMessage(next);
			return;
		}
		if (step === 'next' || step === 'last' || step === 'pageDown') {
			// At the newest: the composer is next, where there is one.
			(editor ?? composer)?.focus();
			return;
		}
		// Past the oldest drawn: the rest of what's loaded first, then older pages, as scrolling back would.
		await viewport.showOlder();
		const older = stepMessage(timelineItems(list), target, 'previous');
		if (older && document.activeElement === target) focusMessage(older);
	}

	/**
	 * Sets `firstScreenDrawn` once the rooms are listed and the open pane (if any) has caught up, and a frame has painted
	 * that: the hidden panels draw their rows in a task of their own after it. A root of its own, gone once that's done,
	 * so the page's updates don't visit it after. Returns what stops it early.
	 */
	function watchFirstScreen(): () => void {
		const stop = $effect.root(() => {
			$effect(() => {
				if (session.starting || paneCatchingUp) return;
				let timer: ReturnType<typeof setTimeout> | undefined;
				let frame = requestAnimationFrame(() => {
					frame = 0;
					timer = setTimeout(() => {
						firstScreenDrawn = true;
						stop();
					});
				});
				return () => {
					if (frame) cancelAnimationFrame(frame);
					clearTimeout(timer);
				};
			});
		});
		return stop;
	}

	// --- Editing ---

	/**
	 * Any message in the open pane can be picked for a move (capability `edit`), anyone's:
	 * the server decides whose it lets you move, and a refusal moves none (MessageSelection.move).
	 */
	/** Anyone who can read may pick messages, to copy them as a log; moving them is offered only to who may edit. */
	function canSelect(event: MessageRecord): boolean {
		return !event.deleted && event.room_id === paneRoom?.id;
	}

	/** Whether a picked message is yours, which the server always lets you move. */
	function ownMessage(id: string): boolean {
		const event = resolveMessage(id);
		return event !== undefined && isOwn(event, session.you);
	}

	/** Whether you may move a picked message to a new thread: yours, or anyone's where `ext:permissions` grants `move_any`. */
	function movable(id: string): boolean {
		const event = resolveMessage(id);
		return event !== undefined && mayMove(event, session.you, yourPermissions(session.server, session.you).move_any);
	}

	/**
	 * Who comes along when picked messages move into a thread: each moved
	 * message's author not in it yet is added to it (§4.2.2), so they still
	 * see their messages. Only where this viewer may add people: with
	 * `add_members` in `you.ext.permissions` (or without that extension), or
	 * in a private room, whose members add people to it (§4.2.4).
	 */
	function moveAuthors(): MoveAuthors | undefined {
		if (!canChangeMembers || session.snapshot.memberChangesUnsupported) return undefined;
		if (!activeRoom?.private && !yourPermissions(session.server, session.you).add_members) return undefined;
		return {
			of: (id) => resolveMessage(id)?.from?.user_id,
			skip: (userId, room) => userId === session.you?.user_id || Boolean(session.rooms.find((other) => other.id === room)?.members?.some((member) => member.user_id === userId))
		};
	}

	/** Where a message sits in the pane and what the viewer may do to it: whether it mentions them is worked out once, for both. */
	function rowOf(event: MessageRecord, grouped: boolean, local = false): MessageRow {
		const mention = mentionsMe(event, session.you);
		return {
			grouped,
			reactions: reactionsFor(event),
			mention,
			pinged: mentions.pinged.includes(event.message_id),
			highlighted: highlightedId === event.message_id,
			selecting: selection.active,
			selected: selection.has(event.message_id),
			editing: editingId === event.message_id,
			caps: capsFor(event, local),
			seenBy: receipts.get(event.message_id),
			...pendingOf(event)
		};
	}

	/** A row's pending marks, and whether its text is unconfirmed: none of either, nothing. */
	function pendingOf(event: MessageRecord): Pick<MessageRow, 'pending' | 'unconfirmed'> {
		const items = pending.marks(event.message_id);
		if (!items.length) return {};
		return { pending: marksOf(items), ...(items.some((item) => item.action.kind === 'edit' || item.action.kind === 'delete') ? { unconfirmed: true } : {}) };
	}

	/** What the toolbar offers: only what the server can do, and only on messages this viewer may change. */
	function capsFor(event: MessageRecord, local = false): MessageCaps {
		// Only this device has it, older than the server keeps (its item's `local`, `markServerEnd`): it can be read,
		// copied and selected, and nothing that asks the server of it.
		if (local) return { reply: false, edit: false, startThread: false, select: canSelect(event), removeReply: false, check: false, react: false, link: false };
		// Edits, moves and deletes are `message` requests: a reader who may not write makes none (`ext:permissions`).
		const writes = session.canEdit && !session.readOnly;
		const own = writes && isOwn(event, session.you);
		// Someone else's message whose text its sender shares with those it mentions, you among them (`ext:editors`): you may edit its text, and nothing else.
		const shared = writes && event.ext !== undefined && session.editors && mayEditText(event, session.you?.user_id);
		// Not connected, and coming back: Reply, React, Edit and Delete work (what they do is queued), and what else asks
		// the server shows, waiting.
		// Connected, these read only `canCompose`, as each row's actions did before (`canQueue` is read only when not).
		const writing = canCompose || canQueue;
		const waiting = !canCompose && canQueue;
		return {
			reply: writing && !event.deleted,
			edit: (own || shared) && !event.deleted,
			startThread: canStartThreads && writing && !event.deleted && !activeThread && event.room_id === activeRoom?.id,
			select: canSelect(event),
			removeReply: own && Boolean(event.reply_to),
			// Its author, or anyone it shares its text with, may tick its task list: a save of the text as it is on the
			// server, so not while waiting.
			check: !event.deleted && (own || shared) && !waiting,
			react: session.canReact && writing && !event.deleted,
			link: !event.deleted,
			...(shared && !own ? { textOnly: true } : {}),
			...(waiting ? { waiting: true } : {})
		};
	}

	/**
	 * The edit ends, saved, cancelled or its message gone: the keyboard goes back to the message's row, where every
	 * edit opens from (its Edit, or `e`), once the editor's going has left it nowhere.
	 */
	function endEdit(): void {
		const id = editingId;
		drafts.edit = undefined;
		if (id === undefined) return;
		void tick().then(() => {
			if (document.activeElement && document.activeElement !== document.body) return;
			document.querySelector<HTMLElement>(`article[data-message-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
		});
	}

	/**
	 * Opens your message `id` in the composer, in place of the draft (`drafts.edit`), from an edit still queued for it if
	 * there is one (the row shows the server's text until that goes), scrolled into view. Another edit open in the pane
	 * ends first, asked about if it changed anything; a voice clip being recorded goes to the draft's files.
	 */
	async function startEdit(id: string): Promise<void> {
		if (drafts.edit?.id === id) return editor?.focus();
		const event = paneRoom?.timeline.events[id] ?? resolveMessage(id);
		if (!event || event.deleted || !(await leaveEdit())) return;
		await composer?.finishRecording();
		const text = queuedEdit(drafts.queuedIn(draftKey(event.room_id)), id)?.text ?? textOf(event);
		drafts.edit = { id, base: text, text, mentions: [], removed: [], titles: {}, files: [] };
		await tick();
		document.querySelector(`article[data-message-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
	}

	/**
	 * Ends the open pane's edit so that something can be done to the draft (a reply, a command, a queued message taken
	 * back), asking first if the edit changed anything: false when it is kept. The composer is back once it resolves.
	 */
	async function leaveEdit(): Promise<boolean> {
		const edit = drafts.edit;
		if (!edit) return true;
		if (editChanged(edit) && !confirm('Discard your changes to the message you’re editing?')) return false;
		drafts.edit = undefined;
		await tick();
		return true;
	}

	/** The message being edited went: what the edit changed goes to the draft, after anything typed there. */
	function editGone(): void {
		const edit = drafts.edit;
		if (edit && editChanged(edit) && drafts.current !== undefined) {
			drafts.add(drafts.current, edit.text);
			if (edit.files.length) drafts.stage(edit.files, drafts.current);
		}
		endEdit();
	}

	/** Saves an edit: the new text, and any embeds removed or renamed in the editor, together. */
	/** `mentions` undefined keeps the message's: an editor of shared text (`ext:editors`) changes only its text. */
	/**
	 * The edit, into the room's queue as any change (`change`). With files attached, they're readied first and kept with
	 * it as a message's are (`queueFiles`); one that can't be has the edit back as it was, where it still can be.
	 */
	function saveEdit(event: MessageRecord, text: string, edits: EmbedEdits | undefined, mentions: string[] | undefined, staged: readonly StagedFile[] = []): void {
		if (!client || !session.canEdit) return;
		const action: QueuedEdit = { kind: 'edit', id: makeRequestId('message'), at: Date.now(), target: event.message_id, text, ...(mentions ? { mentions } : {}), ...(edits ? { edits } : {}), about: aboutMessage(event) };
		const draft = drafts.edit;
		endEdit();
		if (!staged.length) {
			change(event.room_id, action);
			return;
		}
		if (!canCompose && !canQueue) return;
		const key = draftKey(event.room_id);
		queueFiles(key, action, staged, () => {
			if (draft && drafts.current === key && !drafts.edit) drafts.edit = draft;
		}, canCompose);
	}

	function deleteMessage(event: MessageRecord): void {
		if (!client || !session.canEdit) return;
		if (!confirm('Delete this message? This can’t be undone.')) return;
		change(event.room_id, { kind: 'delete', id: makeRequestId('message'), at: Date.now(), target: event.message_id, about: aboutMessage(event) });
	}

	/** The (x) on one of your embeds: saves the message without it. Hosted files and live output go with it, so those ask first. */
	function removeEmbed(event: MessageRecord, embed: Embed): void {
		if (!client || !session.canEdit) return;
		const question = removeEmbedQuestion(embed);
		if (question && !confirm(question)) return;
		feedback.track(client.removeEmbed(event.message_id, embed), 'Removing embed…', undefined, EDIT_REFUSED);
	}

	function removeReply(event: MessageRecord): void {
		if (!client || !session.canEdit) return;
		feedback.track(client.setMessageReply(event.message_id, null), 'Removing reply reference…', undefined, EDIT_REFUSED);
	}

	/**
	 * Asks for a new thread under the active room (capability `rooms`) in the
	 * NewThreadDialog; `createThread` makes it. Threads hang off a top-level
	 * room only.
	 */
	function askNewThread(start: Omit<NewThread, 'room'>): void {
		if (!client || !activeRoom || !canStartThreads || newThread) return;
		newThread = { room: { id: activeRoom.id, title: activeRoom.title, ...(activeRoom.private ? { private: true as const } : {}) }, ...start };
	}

	/** The + on the active room's row in the sidebar: a thread named from scratch. */
	function newThreadInRoom(room: RoomSnapshot): void {
		if (room.id === activeRoom?.id) askNewThread({ title: '', description: '' });
	}

	/**
	 * Start thread on a message: the dialog suggests the message's first line
	 * as the title and begins the description with the message quoted. Threads
	 * don't point at a message, so the link back is the thread's first reply:
	 * it opens with its composer replying to the message (`reply_to` crosses
	 * rooms, §3.5), which stays in the room where it was.
	 */
	function startThread(event: MessageRecord): void {
		if (!activeRoom || event.deleted) return;
		const id = event.message_id;
		// A thread already started from this message (here, or by anyone whose first reply points at it) opens instead.
		// One that has moved to another room since doesn't count (§4.2.4).
		const room = activeRoom.id;
		const existing = [startedThreads.get(id), threadStartedFrom(session.rooms, room, id)]
			.find((thread) => thread !== undefined && session.rooms.some((candidate) => candidate.id === thread && candidate.parentRoomId === room));
		if (existing) {
			chooseThread(existing);
			return;
		}
		askNewThread({ title: threadTitleFor(event), description: threadDescriptionFor(event) ?? '', message: id, replyTo: senderName(event) });
	}

	/**
	 * Creates the thread the NewThreadDialog asked for (§4.2.4), the description as
	 * its `description`; it opens once its `room_update` has arrived. From
	 * select mode the selection then moves into it. A rejection is shown in the
	 * dialog, which stays open, so it only rejects while no thread exists.
	 */
	async function createThread(start: NewThread, thread: { title: string; description?: string }, first?: { text: string; mentions: string[] }): Promise<void> {
		if (!client) throw new Error('Not connected');
		const roomId = start.room.id;
		if (start.moving) {
			const result = await selection.moveToNewThread(client, {
				parentRoomId: roomId,
				...thread,
				// Nothing moves out of a private room into a thread others can see.
				check: moveCheck(() => session.rooms, roomId),
				own: ownMessage,
				movable,
				authors: moveAuthors()
			});
			if (result.room !== undefined) {
				// Yours, though its record may come after the server named it.
				arrivals.mine(result.room);
				includeMembers(start.room, result.room);
			}
			if (result.moved) pendingOpen = { room: roomId, thread: result.room, moved: true };
			else if (result.room === undefined) throw result.error ?? new Error('No messages were moved');
			// The thread exists, so the dialog closes and says why nothing (or not everything) moved.
			else feedback.error(result.error, selection.current?.denied ? 'Some messages couldn’t be moved' : 'No messages were moved');
			if (result.moved && result.unadded) feedback.error(unaddedNote(result.unadded));
			return;
		}
		const result = await client.createRoom({ parentRoomId: roomId, ...thread }).promise;
		if (typeof result.room_id !== 'string' || !result.room_id) throw new Error('Invalid room response');
		if (start.message !== undefined) startedThreads.set(start.message, result.room_id);
		arrivals.mine(result.room_id);
		includeMembers(start.room, result.room_id);
		// The first message goes once it opens (not to one whose privacy was lost); without one, the thread opens with its
		// composer replying to the message it was started on.
		pendingOpen = { room: roomId, thread: result.room_id, ...(start.message !== undefined ? { replyTo: start.message } : {}), ...(first ? { first } : {}) };
	}

	/**
	 * A thread of a private room is private too, seen only by its members (§4.2.4): the room's other members are
	 * added to one started in it, so they see it and its replies, as they see the room's.
	 */
	function includeMembers(room: NewThread['room'], threadId: string): void {
		if (!client || !room.private) return;
		const members = session.rooms.find((candidate) => candidate.id === room.id);
		// A server may list only some of a large room's members (§4.2.1): only those are added.
		const listed = members?.members?.length ?? 0;
		const unlisted = members?.memberCount !== undefined && members.memberCount > listed;
		void addRoomMembers(client, threadId, members, session.you?.user_id).then((failed) => {
			const notes = [...(failed.length ? [couldNotAdd(failed, (userId) => directory.name({ user_id: userId }))] : []),
				...(unlisted ? [`Only the ${listed} members the server listed were added to the thread, of ${members!.memberCount}.`] : [])];
			if (notes.length) feedback.error(notes.join(' '));
		});
	}

	// --- Select mode ---

	function beginSelect(event: MessageRecord): void {
		if (!paneRoom || !canSelect(event)) return;
		composer?.reset();
		editorsAsk = undefined;
		selection.begin(paneRoom.id, event.message_id);
	}

	/**
	 * Moves the selection to the room or thread Move to… picked (capability `edit`).
	 * The destination leaves the pane as it is.
	 */
	async function moveSelection(target: string): Promise<void> {
		if (!client || !paneRoom || !session.canEdit) return;
		if (!session.reachable) return onceBack('Move');
		// Back to the room, everyone is there already; into another room, no one is added. Into a thread, the authors
		// come too.
		const result = await selection.move(client, target, ownMessage, target === activeRoom?.id || placedRoom(target)?.parentRoomId === undefined ? undefined : moveAuthors());
		if (!result.moved && result.error !== undefined) feedback.error(result.error, selection.current?.denied ? 'Some messages couldn’t be moved' : 'No messages were moved');
		else if (result.unadded) feedback.error(unaddedNote(result.unadded));
	}

	/**
	 * Opens the room picker, with a preset made from `$lib/ui/room-picks` (`make`), which loads with the picker: at once
	 * once it has, unless the pane shows something else by then.
	 */
	function openPicker(make: (picks: typeof RoomPicks) => RoomPicks.RoomPick, onpick: (roomId: string) => void): void {
		void roomPicks.component;
		const [room, thread] = [selectedRoomId, activeThread];
		void roomPicks.whenLoaded().then((picks) => {
			if (selectedRoomId === room && activeThread === thread) picker = { preset: make(picks), onpick };
		});
	}

	/**
	 * Move to…: the picker, for the room or thread the picked messages move to (`moveMessages`), starting at the pane's
	 * room's threads, and from a thread with the room first.
	 */
	function askMoveSelection(): void {
		const pane = paneRoom?.id;
		const room = activeRoom && { id: activeRoom.id, title: activeRoom.title };
		if (pane !== undefined && room) openPicker((picks) => picks.moveMessages(pane, room, placedRoom), (roomId) => void moveSelection(roomId));
	}

	/** Move thread to…: the picker, for the room the open thread moves to. */
	function askMoveThread(): void {
		const thread = activeThread;
		const parent = threadRoom?.parentRoomId;
		if (thread && parent !== undefined) openPicker((picks) => picks.moveThread(parent), (roomId) => moveThread(thread, roomId));
	}

	/**
	 * Moves a thread into another room (`room_set` with its new `parent_room_id`, §4.2.4). Its record comes back with
	 * the new parent, and the pane follows it there (`followMovedThread`). The server's refusal is toasted as one; a
	 * server that answered but didn't move it is told apart (`THREAD_NOT_MOVED`).
	 */
	function moveThread(thread: string, target: string): void {
		if (!client) return;
		if (!session.reachable) return onceBack('Move');
		feedback.track(client.updateRoom(thread, { parentRoomId: target }), 'Moving thread…', undefined, 'Move refused');
	}

	/**
	 * The open thread moved to another room (§4.2.4), by you or anyone: the pane goes with it, under its new room, in
	 * place of the destination it was at (not a new history entry). It is the same thread, so all else stays as it was:
	 * what's being written or recorded, the picked messages, where it is scrolled to, the phone's rooms list. A room you
	 * can't open leaves it where it was, as one no longer there.
	 */
	function followMovedThread(parent: string, thread: string): void {
		if (!client) return;
		if (!session.rooms.some((room) => room.id === parent) && !client.viewRoom(parent)) return;
		if (activeRoom?.id !== parent) session.chooseRoom(client, parent);
		selectedRoomId = parent;
		// What it offers was for the thread's place before.
		picker = undefined;
		try {
			replaceState(addressOf(parent, thread), { room: parent, thread, ...(page.state.rooms ? { rooms: true } : {}) });
		} catch {
			// The router isn't started yet (in development): the entry keeps the room it was in, which leads here too.
		}
	}

	/**
	 * Copies Markdown as plain text and, where the browser takes it, as HTML too
	 * (`messageLogHtml`), so a rich editor pastes it formatted, images and all.
	 */
	async function copyRich(markdown: string): Promise<void> {
		if (typeof ClipboardItem === 'undefined' || !navigator.clipboard.write) return navigator.clipboard.writeText(markdown);
		const item = new ClipboardItem({
			'text/plain': new Blob([markdown], { type: 'text/plain' }),
			'text/html': new Blob([messageLogHtml(markdown)], { type: 'text/html' })
		});
		try {
			await navigator.clipboard.write([item]);
		} catch {
			await navigator.clipboard.writeText(markdown);
		}
	}

	/** "Copy to clipboard" in select mode: the picked messages, in timeline order, as Markdown (`messageLog`). Once copied, select mode ends. */
	async function copySelectionLog(): Promise<boolean> {
		const picked = messages.filter((event) => selection.has(event.message_id));
		if (!picked.length) return false;
		try {
			const reactions = (event: MessageRecord) => session.rooms.find((room) => room.id === event.room_id)?.timeline.reactions[event.message_id];
			await copyRich(messageLog(picked, { lookup: resolveMessage, reactions, order: selectableOrder }));
			selection.cancel();
			(editor ?? composer)?.focus();
			return true;
		} catch {
			feedback.error('Unable to copy the messages');
			return false;
		}
	}

	/** The messages moved, but some of their authors weren't added to the thread: how many, and the server's first reason. */
	function unaddedNote(unadded: { failed: number; total: number; error: unknown }): string {
		const who = unadded.failed === unadded.total ? (unadded.total === 1 ? 'the author' : 'the authors') : `${unadded.failed} of ${unadded.total} authors`;
		const reason = unadded.error instanceof Error && unadded.error.message ? `: ${unadded.error.message}` : '';
		return `Moved, but ${who} couldn’t be added to the thread${reason}`;
	}

	/**
	 * "New thread" in select mode (capabilities `edit` and `rooms`): the
	 * NewThreadDialog suggests a title from the earliest selected message, and
	 * the selection moves into the thread once it exists. A selection that
	 * can't all move is refused before anything is asked or created.
	 */
	function newThreadFromSelection(): void {
		if (!paneRoom || !session.canEdit) return;
		const unmovable = selection.checkMovable(movable);
		if (unmovable) {
			feedback.error(unmovable);
			return;
		}
		const first = selection.earliest(messages.map((event) => event.message_id));
		askNewThread({ title: threadTitleFor(first !== undefined ? resolveMessage(first) : undefined), description: '', moving: selection.ids.length });
	}

	/**
	 * Files pasted while focus is outside any field (on the timeline, say)
	 * attach to the draft, as they would pasted into the composer.
	 */
	function windowPaste(event: ClipboardEvent): void {
		if (event.defaultPrevented || !canAttach) return;
		if (inField(keyOrigin(event))) return;
		const files = pastedFiles(event.clipboardData);
		if (!files.length) return;
		event.preventDefault();
		stageFiles(files);
	}

	/** A file dropped anywhere else is refused, rather than opening in place of the app. */
	function refuseDrop(event: DragEvent): void {
		if (event.defaultPrevented || !carriesFiles(event.dataTransfer)) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
	}

	/** A modal dialog is open, such as Preferences or a form: a shortcut opens no other over it. */
	function modalOpen(): boolean {
		try {
			return document.querySelector('dialog:modal') !== null;
		} catch {
			// A browser without `:modal`.
			return false;
		}
	}

	/**
	 * What an event happened on: inside a shadow root (emoji-mart's picker), the element there, not its host, which
	 * the event's `target` names once it is out of the shadow root, and which is no field.
	 */
	function keyOrigin(event: Event): EventTarget | null {
		return event.composedPath()[0] ?? event.target;
	}

	/** Where text is written, whose keys are its own: `?` there is a character. */
	function inField(target: EventTarget | null): boolean {
		return target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select') !== null);
	}

	/** `?` outside a field, or Ctrl+/ (⌘/ on a Mac) anywhere: the key that shows the keyboard shortcuts. */
	function shortcutsKey(event: KeyboardEvent): boolean {
		if (event.altKey || event.isComposing) return false;
		// With Shift too: on many layouts (German, Nordic, Spanish) `/` is Shift+7.
		if (event.ctrlKey || event.metaKey) return event.key === '/';
		return event.key === '?' && !inField(keyOrigin(event));
	}

	function windowKeydown(event: KeyboardEvent): void {
		tabbing = event.key === 'Tab';
		// ↑ or ↓ with the keyboard nowhere (a guest who only reads has no composer to go up from, and the page starts
		// with nothing focused, or on the conversation itself after its skip link): onto the newest message, and from there
		// the timeline's keys (timelineKey).
		if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && (event.target === document.body || event.target === document.documentElement || (event.target instanceof HTMLElement && event.target.classList.contains('ap-shell-main'))) &&
			!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.defaultPrevented && !modalOpen()) {
			if (focusNewestMessage()) event.preventDefault();
			return;
		}
		// The keyboard shortcuts, signed in, from anywhere on the page but another dialog (lib/ui/shortcuts.ts lists them).
		// The key is read first, so typing calls nothing more here.
		if ((event.key === '?' || event.key === '/') && client && !connectOpen && !event.defaultPrevented && shortcutsKey(event) && !modalOpen()) {
			event.preventDefault();
			shortcutsOpen = true;
			return;
		}
		// Alt+↑/↓ (⌥ on a Mac): the room or thread above or below the open one in the rooms list, and with Shift the
		// room, past any threads, from anywhere but a dialog or a field other than the composer. On a row in Rooms Alt+↑/↓
		// moves it instead: the Sidebar's reorderKey takes it first (Private's rows, in order of activity, step as anywhere else). A room listed to join opens to read, as a click does.
		// With nowhere to go (an end of the list), the key is the field's or the page's as usual.
		if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.ctrlKey && !event.metaKey && !event.defaultPrevented && client && !connectOpen && !modalOpen()) {
			const origin = keyOrigin(event);
			if (inField(origin) && !(origin as HTMLElement).closest('#message-input')) return;
			const row = nextRoomRow(document.querySelector('.ap-shell-side') ?? document, event.key === 'ArrowDown' ? 1 : -1, event.shiftKey);
			if (!row) return;
			event.preventDefault();
			row.click();
			return;
		}
		// `/` outside a field, or Ctrl+Alt+/ (⌘⌥/ on a Mac) anywhere, searches local history's messages, and Ctrl+K (⌘K)
		// its rooms and threads, from anywhere on the page but another dialog; there, and before signing in, the keys are
		// the browser's as usual. Ctrl/⌘F is always the browser's find. In search, Ctrl+Alt+/ and Ctrl/⌘K switch to
		// their mode (SearchDialog).
		// The key is read first, so typing calls nothing more here.
		const searching = (event.key === '/' || event.ctrlKey || event.metaKey) && !event.defaultPrevented && canSearch && !connectOpen ? searchKey(event, event.key === '/' && !inField(keyOrigin(event))) : undefined;
		if (searching && !modalOpen()) {
			event.preventDefault();
			searchMode = searching;
			return;
		}
		// Escape over the description with the keyboard on the header (its Edit or ×): a step back, as in the sheet itself.
		if (event.key === 'Escape' && roomEdit.shown && !event.defaultPrevented && !modalOpen()) {
			event.preventDefault();
			descriptionEscape();
			return;
		}
		// Escape in a dialog (the NewThreadDialog, the keyboard shortcuts) closes it and keeps the selection.
		if (event.key !== 'Escape' || !selection.active || newThread || modalOpen()) return;
		selection.cancel();
		(editor ?? composer)?.focus();
	}
</script>

<svelte:window onpagehide={() => { releasePreviewWaits(); draftKeeper.flush(); }} onpopstate={() => showTitleAgain(document)} onkeydown={windowKeydown} onpointerdowncapture={() => (tabbing = false)} onpaste={windowPaste} ondragover={refuseDrop} ondrop={refuseDrop} onfocus={() => { presence.focus(); refreshNotificationPermission(); }} onblur={() => presence.blur()} />
<svelte:document onclick={mediaAskClick} onvisibilitychange={() => { presence.visibilityChanged(); refreshNotificationPermission(); if (document.visibilityState === 'hidden') { keepView(); releasePreviewWaits(); void historyKeeper?.flush(); draftKeeper.flush(); } }} />

<svelte:head>
	<title>{pageTitle}</title>
	<meta name="description" content="Apron, a chat frontend for the Apron Chat Protocol." />
	<!-- Its text, set as text: whom the pane's messages mention who isn't here, greyed (absentMentionsCss). -->
	<svelte:element this={'style'}>{absentMentionsStyle}</svelte:element>
	<!-- Link previews. og.png is apron.chat's `npm run screenshot -- og`; absolute, as crawlers require. -->
	<meta property="og:type" content="website" />
	<meta property="og:site_name" content="Apron" />
	<meta property="og:title" content="Apron" />
	<meta property="og:description" content="Apron, a chat frontend for the Apron Chat Protocol." />
	<meta property="og:url" content="https://web.apron.chat/" />
	<meta property="og:image" content="https://web.apron.chat/og.png" />
	<meta property="og:image:width" content="2400" />
	<meta property="og:image:height" content="1260" />
	<meta property="og:image:alt" content="The Apron web client: an engineering room with a mention, a replied-to message, reactions and a benchmark in a terminal, beside rooms, a thread, direct messages and members." />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>

{#if client && links.asked && signInLinkDialog.component}
	{@const SignInLinkDialog = signInLinkDialog.component}
	<!-- Signed in here, guests too, where a link can add a way in (`addAs`): the link may have been sent for that. -->
	<SignInLinkDialog
		link={links.asked}
		current={{
			url: client.url, keptSession: Boolean(snapshot.keptSession),
			...(links.asked.server && links.asked.server !== client.url ? { targetKeptSession: client.keptSessionFor(links.asked.server) } : {}),
			...(snapshot.passkeySession && session.you ? { signedInAs: session.you.name ? `${withoutBidiOverrides(session.you.name)} (@${session.you.user_id})` : `@${session.you.user_id}` } : {}),
			...(snapshot.authenticated && snapshot.you && snapshot.server?.auth.includes('email') ? { addAs: snapshot.you.name ? `${withoutBidiOverrides(snapshot.you.name)} (@${snapshot.you.user_id})` : `@${snapshot.you.user_id}` } : {})
		}}
		onconfirm={() => links.confirm()} onadd={() => links.addAsked()} oncancel={() => links.cancel()}
	/>
{/if}
{#if !client}
	<AppShell viewport />
{:else if elsewhere}
	<main class="ap-elsewhere" data-testid="open-elsewhere">
		<EmptyState title="Apron is open in another window" detail={`Only one window at a time connects to ${serverLabel(elsewhere)} in this browser. Do you want to use Apron in this window?`}>
			{#snippet actions()}<Button variant="primary" data-testid="use-here" onclick={useHere}>Use here</Button>{/snippet}
		</EmptyState>
	</main>
{:else if connectOpen}
	<ConnectScreen
		{client} {session} bind:serverInput bind:displayName {passkeyUnavailable} bind:recentServers
		canCancel={!disconnected && (session.rooms.length > 0 || session.ready || offeringLink)} initialScheme={connectScheme}
		initialError={links.failure?.error} initialChoosing={connectChoosing} linked={offeringLink && linked ? { server: linked.server, room: linked.room } : undefined}
		onconnect={leaveBackend} onconnected={connected} oncancel={stayAfterOffer} onsignout={signedOut}
		onnewtab={connectNewTab ? connectInNewTab : undefined}
	/>
{:else}
<!-- A message row's embed, through the app's media gates. -->
{#snippet messageEmbed(item: MessageEmbed)}{@const embed = sourceEmbed(item.embed)}{#if embed}<EmbedItem {embed} upload={item.upload} detail={item.detail} />{/if}{/snippet}
<!-- The pane's history waiting as the server asked, where its messages will appear: it loads by itself at zero. -->
{#snippet historyNotice()}{#if historyWait}<RateLimitNotice scope="history" until={historyWait.until} />{/if}{/snippet}
{#snippet membersToggle()}<PanelToggle bind:this={memberListToggle} side="right" panel="member list" open={memberListOpen} ontoggle={toggleMemberList} />{/snippet}
<!-- Kept through a drag that collapses the list, so the drag still ends on it. -->
<!-- Kept while shut (hidden), so its border slides with the list's. -->
{#snippet membersHandle()}<SidebarHandle layout={memberList} name="member list" oncollapse={() => memberListToggle?.focus()} />{/snippet}
<AppShell
	viewport
	slides={slidesReady}
	sideCollapsed={sidebar.collapsed}
	resizing={sidebar.resizing || memberList.resizing}
	membersOpen={memberListOpen}
	membersWide={memberListWide}
	pane={mobilePane}
	peek={narrow && activeRoom !== undefined}
	onpeek={closeRooms}
	sideWidth={sidebar.width}
	membersWidth={memberList.width}
	mainLabel="Conversation"
	mainAttach={dropFiles}
	membersToggle={memberListWide ? membersToggle : undefined}
	membersHandle={memberListWide ? membersHandle : undefined}
>
	{#snippet sideToggle()}<PanelToggle side="left" panel="rooms" open={!sidebar.collapsed} ontoggle={() => sidebar.toggle()} />{/snippet}
	{#snippet side()}
		<Sidebar
			drawRooms={sideDrawn} client={client!} {session} {people} {roomSuggestions} {backendLabel} serverLook={currentLook} serverAddress={client?.url} account={addedAccount} order={roomOrder} threads={listedThreads} {activeThread} mentions={mentions.byRoom} unread={unread.byRoom} pending={pending.counts} onpending={(roomId) => void jumpToPending(roomId)} bind:displayName {passkeyUnavailable}
			notificationsEnabled={notificationsActive} notificationsSupported={notificationState !== 'unsupported'} notificationPermission={notificationState} notifyScopes={notifyScopes} onnotifications={toggleNotifications} onnotifyscopes={setNotifyScopes} ontestnotifications={testNotifications}
			webPush={webPushPreference({ key: webPushKey(session.server), accountKey: webPushServerKey, supported: webPushAvailable, homeScreen: !webPushAvailable && needsHomeScreen(), active: webPushActive, heldBy: webPushHeldBy, offered: webPushOffered, installable: canOfferInstall(installPrompt), error: webPushError, status: webPushStatus })} onwebpush={pushHere} oninstallapp={installApp}
			pause={canPause ? { ...(pausedUntil !== undefined && isPaused(pausedUntil) ? { until: pausedUntil } : {}) } : undefined} onpause={pauseNotifications} onresume={() => client?.setMute(false) ?? Promise.resolve()}
			onsignin={previewMode ? undefined : (name, scheme) => openConnect(scheme ? { scheme, name } : { signIn: true, name })}
			returnTo={activeRoom ? (activeThread ? threadTitle(activeThread) : activeRoom.title) : undefined} onreturn={closeRooms}
			onroom={chooseRoom} onthread={chooseThread} onopenthread={openThreadCard} onjoin={joinRoom} onopenroom={openWithoutJoining} onleavethread={leaveThread} oncreateroom={(roomId, options) => (pendingJoin = { room: roomId, private: options.private })} onnewthread={newThreadInRoom} onsignout={signedOut} keptHistory={historyKeeper}
			onnewprivate={canStartPrivate ? () => (newPrivateOpen = true) : undefined}
		/>
	{/snippet}
	{#snippet sideHandle()}<SidebarHandle layout={sidebar} />{/snippet}
	<!-- The notifications offer, pointing at Preferences while the rooms list (and its gear) shows; above the composer otherwise. -->
	{#snippet nudge()}
		{#if notifyOffer}<NotifyPrompt {...notifyOffer} whenClosed={webPushAvailable && Boolean(webPushServerKey)} pointer onaccept={acceptNotifyOffer} ondecline={declineNotifyOffer} />
		{:else if installOffer && installNudge.component}{@const InstallPrompt = installNudge.component}<InstallPrompt way={installOffer} alerts={installAlerts} oninstall={installApp} ondecline={declineInstallOffer} />{/if}
	{/snippet}

	{#snippet main()}
		{#if dropping}<DropZone />{/if}
		{#if activeRoom}
			<RoomHeader
				room={activeRoom}
				pane={paneRoom ?? activeRoom}
				showTopic={!pinnedDescription}
				ondescription={sheetShown ? (editingDescription ? undefined : closeDescription) : descriptionPutAway ? openDescription : descriptionDrafted && !pinnedDescription && canEditPane ? editDescription : undefined}
				descriptionUpdated={descriptionEdited}
				descriptionDraft={descriptionDrafted && canEditPane}
				reading={sheetShown && !editingDescription ? { onedit: canEditPane ? editDescription : undefined, onclose: closeDescription } : undefined}
				editing={editingDescription && roomEdit.editing ? {
					title: roomEdit.editing.title, ontitle: editDescriptionTitle, draft: descriptionDrafted, saving: roomEdit.task.busy, disabled: !canCompose, error: roomEdit.task.note,
					onsave: saveDescription, oncancel: cancelDescriptionEdit
				} : undefined}
				threadTitle={activeThread ? threadTitle(activeThread) : undefined}
				typing={typingNames}
				replyCount={activeThread ? threadReplyCount : undefined}
				moreReplies={Boolean(activeThread && threadRoom?.olderAvailable)}
				waiting={Boolean(historyWait)}
				updating={headerLineShown}
				canEdit={canEditPane}
				editDisabled={!paneSteady || !session.reachable}
				canLeave={session.canManageRooms && !session.readOnly && Boolean(paneRoom?.joined)}
				canJoin={session.canManageRooms && !session.readOnly && Boolean(paneRoom) && !paneRoom?.joined}
				{memberListOpen}
				memberListToggle={!memberListWide}
				{unreadElsewhere}
				{mentionsElsewhere}
				onsearch={canSearch ? () => (searchMode = 'messages') : undefined} {searchHint} onshortcuts={searchHint ? () => (shortcutsOpen = true) : undefined}
				onback={openRooms} onroom={backToRoom} onedit={editDescription} onleave={leavePane} onmove={askMoveThread} canMove={canMovePaneThread} oncopylink={copyPaneLink} onjoin={joinPane} onmemberlist={toggleMemberList}
				onmute={canMuteRoom ? mutePane : undefined}
			/>
			<!-- The description over the pane, read or edited: its buttons (and the title being edited) are the header's. -->
			{#if sheetShown && editTarget && descriptionSheet.component}
				{@const DescriptionSheet = descriptionSheet.component}
				{#key editTarget.id}
					<DescriptionSheet room={editTarget} thread={Boolean(activeThread)} edit={roomEdit} {people} rooms={roomSuggestions} onmention={refreshMembers} onopenroom={openMentionedRoom} onsave={saveDescription} onclose={closeDescription} onescape={descriptionEscape} onfold={descriptionPutAway || descriptionShowsCut ? foldDescription : undefined} pointer={descriptionByPointer} />
				{/key}
			{/if}

			<ConnectionNotice {session} bind:dismissedFor={connectionDismissedFor} onretry={signInAgain} ondismiss={() => (editor ?? composer)?.focus()} />
			<!-- Offline: what still works, on the header's edge (above it, on a phone), until put away. -->
			{#if session.offlineShown && !offlineDismissed}<OfflineBanner ondismiss={() => { offlineDismissed = true; (editor ?? composer)?.focus(); }} />{/if}
			{#if activeThread && !activeThreadEntry}
				<div class="ap-shell-banner">
					<StatusBanner>
						Thread is not available
						{#snippet icon()}<IconButton label="Back to room" class="ap-status-back" onclick={backToRoom}><ChevronLeft size={18} aria-hidden="true" /></IconButton>{/snippet}
					</StatusBanner>
				</div>
			{/if}

			{#if addedHere && activeRoom}
				{@const added = activeRoom}
				<AddedBanner
					testid="added-banner" busy={addedTask.busy || !paneSteady} error={addedTask.note} muted={added.mutedUntil !== undefined}
					onmute={canMuteRoom ? () => muteAdded(added.id, true) : undefined} onunmute={canMuteRoom ? () => muteAdded(added.id, false) : undefined}
					onleave={session.canManageRooms && !session.readOnly ? leavePane : undefined} ondismiss={() => keepAdded(addedRooms.filter((id) => id !== added.id))}
				/>
			{/if}

			{#if pinnedDescription && !descriptionMakesWay}
				{@const pinned = pinnedDescription}
				{#key pinned.id}
					<ThreadDescription description={pinned.description} thread={Boolean(activeThread)} onopenroom={openMentionedRoom} ondismiss={() => (hiddenDescriptions = hideDescription(hiddenDescriptions, draftKey(pinned.id), pinned.description))}
						onexpand={openDescription} onedit={canEditPane ? editDescription : undefined} editDisabled={!paneSteady || !session.reachable} onclip={(cut) => clipDescription(pinned.id, cut)} draft={descriptionDrafted && canEditPane} ondraft={editDescription} />
				{/key}
			{/if}


			<!-- Outside the log, so it's announced once as a status rather than as an entry each time older messages load. -->
			{#if olderLoading}<TimelineLoading top label={activeThread ? 'Loading earlier replies…' : 'Loading earlier messages…'} />{/if}
			<!-- The log's rows take the keyboard (timelineKey): its keys move between them. -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<div class={['ap-timeline', pickingRow && 'ap-timeline-picking']} bind:this={viewport.messageScroll} onscroll={trackScroll} onkeydown={timelineKey} onfocusin={timelineFocusin} {@attach greyedMentionTips} {@attach markFirstMessages} data-testid="message-list" role="log" aria-live="polite" aria-label={`${activeThread ? threadTitle(activeThread) : activeRoom.title} messages`}>
				<FloatingDayPill label={viewport.floatingDay.label} shown={viewport.floatingDay.shown && !olderLoading} testid="floating-day" />
				{#if session.showReconnectDivider}
					<TimelineDivider kind="gap" testid="reconnect-divider" />
				{/if}
				<!-- No messages yet: placeholders, not thread cards on their own. -->
				{#if timelineHeld}
				{#if messages.length === 0 && session.readingLocally && !paneRoom?.loaded}
					<!-- Not connected, with nothing of it on this device: it can't load until the connection is back, so it says
					     so. One loaded before the connection went, and empty, says so instead, as when connected. -->
					{#if session.offline}
						<EmptyState title="Not available offline" detail="Loads once you’re back online." class="ap-empty-offline" />
					{:else}
						<EmptyState title="Not available yet" detail="Loads once reconnected." class="ap-empty-offline" />
					{/if}
				{:else}
					<TimelineLoading label={activeThread ? 'Loading replies…' : 'Loading messages…'} rows={activeThread ? 3 : 6} notice={historyWait ? historyNotice : undefined} />
				{/if}
				<!-- What you sent, after it. -->
				{#each heldTail as item (item.key)}
					<TimelineMessage row={() => tailView(item)} on={messageHandlers} testids={MESSAGE_TESTIDS} embed={messageEmbed} />
				{/each}
				{:else if timeline.length === 0 && !privateIntro && !paneTail.length}
					<EmptyState title={activeThread ? 'No replies yet' : 'Nothing here yet'} detail={activeThread ? 'Reply below to continue the thread.' : `Start the conversation in ${activeRoom.title}.`} />
				{:else}
					{#if privateIntro}
						<PrivateIntro {...privateIntro} testid="private-intro" />
					{:else if historyEndLine}
						<TimelineDivider kind="gap" label={historyEndLine} testid="history-end" />
					{/if}
					<!-- Your unsent messages after it, oldest first: each one's row is the one its message lands in (`itemKey`). -->
					{#each paneItems as item (itemKey(item))}
						{#if item.kind === 'date'}
							<TimelineDivider label={item.label} sticky={false} />
						{:else if item.kind === 'thread'}
							<ThreadCard entry={item.entry} unread={unread.byRoom[item.entry.id]} mentions={mentions.byRoom[item.entry.id]} onopen={() => openThreadCard(item.entry.id)} />
						{:else if item.kind === 'notice'}
							<NoticeLine notice={item.notice} onopenroom={openMentionedRoom} ondismiss={dismissNotice} />
						{:else if item.kind === 'members'}
							<MembershipLine joined={item.joined} left={item.left} logId={item.logId} />
						{:else if item.kind === 'renamed'}
							{@const what = activeThread ? 'Thread' : 'Room'}
							<SystemLine timestamp={idMillis(item.logId)} timelineItem testid={activeThread ? 'thread-renamed' : 'room-renamed'}>{#if item.title}{what} renamed to <span class="ap-msg-text">“{item.title}”</span>{:else}{what} name cleared{/if}</SystemLine>
						{:else if item.kind === 'server-end'}
							<TimelineDivider kind="gap" label="Server history ends here" testid="server-history-end" />
						{:else if item.kind === 'gap'}
							<TimelineDivider kind="gap" label={`${item.count.toLocaleString()} ${item.count === 1 ? 'message' : 'messages'} not shown`} action="Load history gap" onaction={gaps.reveal} testid="history-gap" />
						{:else}
							<!-- An unsent message and the message it lands as take this one branch, so its row stays as it lands. -->
							{#if item.kind === 'message' && item.event.message_id === viewport.newDividerAt}
								<TimelineDivider kind="new" testid="new-divider" />
							{/if}
							<TimelineMessage
								row={() => (item.kind === 'unsent' ? tailView(item) : messageView(shownRecord(item.event), rowOf(item.event, item.grouped, item.local), messageContext))}
								on={messageHandlers}
								testids={MESSAGE_TESTIDS}
								embed={messageEmbed}
							/>
						{/if}
					{/each}
				{/if}
			</div>

			{#if timeline.length > 0 && !viewport.latestVisible}
				<JumpBar count={viewport.unseenCount} mentions={mentions.unseen.length} onjump={() => viewport.jumpToLatest()} onjumpmention={jumpToMention} />
			{/if}

			<div class="ap-shell-nudge-inline" aria-live="polite">
				{#if notifyOffer}<NotifyPrompt {...notifyOffer} whenClosed={webPushAvailable && Boolean(webPushServerKey)} onaccept={acceptNotifyOffer} ondecline={declineNotifyOffer} />
				{:else if installOffer && installNudge.component}{@const InstallPrompt = installNudge.component}<InstallPrompt way={installOffer} alerts={installAlerts} oninstall={installApp} ondecline={declineInstallOffer} />{/if}
			</div>
			<TypingIndicator names={typingNames} class="ap-shell-typing" />
			<!-- Floats just above the composer, in the gap under the last message, rather than taking a line: nothing moves. -->
			{#if (checkingShown || historyWait) && timeline.length > 0}<TimelineLoading float label={activeThread ? 'Checking for new replies…' : 'Checking for new messages…'} notice={historyWait ? historyNotice : undefined} />{/if}
			<span class="ap-sr" role="status" aria-live="polite" data-testid="pending-refused">{pending.said}</span>
			<!-- The way back over, after the page said it was down: for a moment, and only then. -->
			{#if backOnline && !checkingShown && !historyWait}<TimelineLoading float label={backOnline} testid="back-online">{#snippet icon()}<Check size={14} class="ap-tlstatus-done" aria-hidden="true" />{/snippet}</TimelineLoading>{/if}
			<!-- A wait the server asked for on sending or uploads, above the composer it holds back. -->
			{#if (sendNotice || uploadNotice) && !selection.active && !session.readOnly}
				<div class="ap-shell-waits">
					{#if sendNotice}
						{@const wait = sendNotice}
						<RateLimitNotice scope="message" until={wait.until} ondismiss={() => (dismissedSendWait = wait.until)} />
					{/if}
					{#if uploadNotice}
						{@const wait = uploadNotice}
						<RateLimitNotice scope="upload" until={wait.until} ondismiss={() => (dismissedUploadWait = wait.until)} />
					{/if}
				</div>
			{/if}

			{#if selection.active}
				{#if selectionBar.component}
					{@const SelectionBar = selectionBar.component}
					<SelectionBar
						{selection} onmove={canMoveSelection ? askMoveSelection : undefined} canCreateThread={canMoveSelection && canStartThreads}
						onnewthread={newThreadFromSelection} onfill={() => selection.fillBetween(selectableOrder)} oncopy={copySelectionLog}
						oncancel={() => { selection.cancel(); (editor ?? composer)?.focus(); }}
					/>
				{/if}
			{:else if session.readOnly}
				<ReadOnlyBar guest={!session.passkeySession} canSignIn={signInScheme(session.server, passkeyUnavailable) !== undefined} archive={archiveNote} onsignin={() => openConnect({ signIn: true })} />
			{:else}
				<!--
					The line saying whom the draft mentions who isn't here, and whether Send adds them first; and the ask whether
					those a message mentions may edit its checklist. No whitespace between the blocks, so that with neither it
					stays :empty, without padding. Here, not beside the timeline's floating notices, which a scroll redraws
					(perf budget: scroll-timeline). A live region that stays, so each is read out as it arrives while the focus
					stays in the composer.
				-->
				<div class="ap-shell-ask" aria-live="polite">
					{#if lineNames.length && !(editorsAsk && editorsAsk.roomId === paneRoom?.id) && mentionAddLine.component}
						{@const MentionAddLine = mentionAddLine.component}
						<MentionAddLine
							names={lineNames} thread={Boolean(activeThread)}
							busy={Boolean(paneMentionAdding)} add={addMentioned} onchange={(add) => { if (paneRoom) addMentionedChoices = { ...addMentionedChoices, [paneRoom.id]: add }; }}
						/>
					{/if}{#if editorsAsk && editorsAsk.roomId === paneRoom?.id && editorsNudge.component}
						{@const EditorsPrompt = editorsNudge.component}
						<EditorsPrompt
							names={editorsAsk.userIds.map((userId) => directory.name({ user_id: userId }))}
							onshare={() => answerEditors(true)} onsend={() => answerEditors(false)} oncancel={() => { dismissMentionAsk(); (editor ?? composer)?.focus(); }}
						/>
					{/if}
				</div>
				{#if editingEvent && drafts.edit && messageEditor.component}
					<!-- Your message being edited, in the composer in place of the draft, which waits as it was. -->
					{@const MessageEditor = messageEditor.component}
					{@const event = editingEvent}
					{@const textOnly = capsFor(event).textOnly}
					<!-- Who it mentions from an edit still queued for it, if any, as its text (`startEdit`). -->
					{@const queued = queuedEdit(drafts.queuedIn(draftKey(event.room_id)), event.message_id)}
					{#key drafts.edit}
						<!-- Someone else's message that shares its text with you (`ext:editors`): only the text is yours to change. -->
						<MessageEditor bind:this={editor} text={drafts.edit.base} draft={drafts.edit} quote={replyPreview(event.message_id)} onjump={() => void jumpToMessage(event.message_id, undefined, false)} embeds={textOnly ? NO_EMBEDS : embedsOf(event)} uploads={session.uploads} mentions={queued?.mentions ?? event.body?.mentions} {people} rooms={roomSuggestions} onsave={(text, edits, mentions, files) => saveEdit(event, text, edits, textOnly ? undefined : mentions, files)} oncancel={endEdit} onmention={refreshMembers}
							canUpload={canAttach} uploadLimits={serverMedia(session.server).upload} onfiles={stageFiles} />
					{/key}
				{:else}
				<Composer
					bind:this={composer}
					bind:value={drafts.text}
					pane={draftKey(activeThread ?? selectedRoomId ?? session.activeRoomId ?? '')}
					bind:mentions={composerMentions}
					bind:dismissed={drafts.dismissed}
					placeholder={activeThread ? `Reply in ${threadTitle(activeThread)}` : `Message ${activeRoom.title}`}
					holdSend={!(canCompose || canQueue) || Boolean(paneMentionAdding)}
					sending={paneAwaitsPreviews}
					canUpload={session.capabilities['embed:upload'] && !composingLive}
					live={composingLive}
					uploadLimits={serverMedia(session.server).upload}
					canCommand={session.capabilities.command}
					{people}
					{outsiders}
					quiet={quietMentions}
					outsideLabel={activeThread ? 'Not in thread' : 'Not in room'}
					rooms={roomSuggestions}
					commands={commands.offer}
					reply={drafts.reply ? replyPreview(drafts.reply) : undefined}
					onjumpreply={() => drafts.reply && void jumpToMessage(drafts.reply, undefined, false)}
					oninput={composerInput} onsend={() => sendMessage()} files={drafts.files} onfiles={stageFiles} onunstage={(id) => { drafts.unstage(id); editorsAsk = undefined; }} onrename={(id, title) => drafts.rename(id, title)} oncancelreply={cancelReply} onescape={dismissMentionAsk} onup={focusNewestMessage} onrecall={recallSent}
					onmention={refreshMembers}
					waitUntil={composerWait}
				/>
				{/if}
			{/if}
		{:else}
			<NoRoom {session} server={serverLabel(client?.url ?? serverInput)} onconnect={() => openConnect()} onchangeserver={previewMode ? undefined : disconnect} />
		{/if}
	{/snippet}
	{#snippet members()}
		<MemberListSidebar {client} {session} room={paneRoom} open={memberListOpen} drawRows={memberRowsDrawn} canChange={canChangeMembers} canAdd={canAddMembers} canMessage={canStartPrivate} onnamed={(roomId) => arrivals.mine(roomId)} onopenroom={openPrivateRoom} />
	{/snippet}
	<!--
		Outside the conversation pane, which a phone hides while the room list shows: a modal there doesn't render,
		so the + on a room's row would open nothing. It floats over whichever pane is up; the new thread opens in the
		conversation pane once it exists.
	-->
	{#if newThread && newThreadDialog.component}
		{@const start = newThread}
		{@const NewThreadDialog = newThreadDialog.component}
		{#key start}
			<NewThreadDialog room={start.room} title={start.title} description={start.description} replyTo={start.replyTo} moving={start.moving}
				enabled={canStartThreads && canCompose && (!start.moving || session.canEdit)}
				{people} rooms={roomSuggestions} onmention={refreshMembers}
				oncreate={(thread, first) => createThread(start, thread, first)} onclose={() => (newThread = undefined)} />
		{/key}
	{/if}
	{#if searchMode && client && searchDialog.component}
		{@const SearchDialog = searchDialog.component}
		<SearchDialog
			{client} mode={searchMode} keeper={sessionKeeper()} {backfill} offline={!session.ready} noNetwork={session.offline} rooms={session.rooms} listed={snapshot.directory} threadsListed={snapshot.threadDirectory} unread={unread.byRoom} mentions={mentions.byRoom}
			canList={session.canManageRooms} {roomSuggestions} initial={paneRoom ? `room:#${paneRoom.id} ` : ''} note={searchNote()} keys={searchKeys}
			onopen={openFound} onopenroom={openSwitched} kept={historySettings.title} onhistory={showHistoryPreferences} onclose={() => (searchMode = undefined)}
		/>
	{/if}
	{#if picker && client && roomPickerDialog.component}
		{@const asked = picker}
		{@const RoomPickerDialog = roomPickerDialog.component}
		{#key asked}
			<RoomPickerDialog
				{client} preset={asked.preset} rooms={session.rooms} listed={snapshot.directory} threadsListed={snapshot.threadDirectory} unread={unread.byRoom} mentions={mentions.byRoom}
				canList={session.canManageRooms} {roomSuggestions} onpick={asked.onpick} onclose={() => (picker = undefined)} testid="room-picker"
			/>
		{/key}
	{/if}
	{#if commands.shown && commandReference.component}
		{@const CommandReferenceDialog = commandReference.component}
		{@const reference = commands.reference}
		<CommandReferenceDialog sections={reference.sections} loading={reference.loading} error={reference.error} notice={reference.notice} onuse={(name) => commands.use(name)} onclose={() => commands.close()} />
	{/if}
	{#if shortcutsOpen && shortcutsDialog.component}
		{@const ShortcutsDialog = shortcutsDialog.component}
		<ShortcutsDialog onclose={() => (shortcutsOpen = false)} />
	{/if}
	{#if newPrivateOpen && newPrivateDialog.component}
		{@const NewPrivateDialog = newPrivateDialog.component}
		<NewPrivateDialog client={client!} {session} enabled={canStartPrivate && session.reachable} waiting={session.reachable ? undefined : onceBackNote('Start a conversation')} onnamed={(roomId) => arrivals.mine(roomId)} onopen={openPrivateRoom} onclose={() => (newPrivateOpen = false)} />
	{/if}
	<!--
		Popovers over the whole page, outside the member list: they open from messages too, and must show while it's shut.
		Each loaded on demand and mounted once first opened; the state that opens it is here from the start, and one
		opened before its code has come lets go on a press elsewhere or Escape rather than opening late (`Lazy.once`).
	-->
	{#if serverPaneHost.once(Boolean(serverPane.anchor), () => serverPane.close(), serverPane.anchor)}
		{@const ServerPane = serverPaneHost.component!}
		<ServerPane {client} {session} onnewserver={previewMode ? undefined : () => openConnect({ another: true })} ondisconnect={previewMode ? undefined : disconnect} />
	{/if}
	{#if profileCardHost.once(Boolean(profileCard.current), () => profileCard.close(), profileCard.current?.anchor)}
		{@const ProfileCard = profileCardHost.component!}
		<ProfileCard {client} {session} room={paneRoom} canChange={canAddMembers} canMention={Boolean(composer) && (canCompose || canQueue) && !selection.active} canMessage={canStartPrivate} onmention={(userId) => composer?.mention(userId)} onnamed={(roomId) => arrivals.mine(roomId)} onopenroom={openPrivateRoom} />
	{/if}
	{#if pendingMenuHost.once(Boolean(pendingMenu.current), () => pendingMenu.close(), pendingMenu.current?.anchor)}{@const PendingMenu = pendingMenuHost.component!}<PendingMenu />{/if}
	{#if reactorsPopover.once(Boolean(reactorsList.current), () => reactorsList.close(), reactorsList.current?.anchor)}{@const ReactorsPopover = reactorsPopover.component!}<ReactorsPopover />{/if}
	<!-- An uploaded Markdown file, rendered full screen, or a plain text file as written: opened from its card in the timeline. -->
	{#if docViewerHost.once(docViewer.open, () => docViewer.closed())}{@const DocViewerHost = docViewerHost.component!}<DocViewerHost />{/if}
	<!-- While reconnecting, the banner at the top already says what went wrong (statusLabel). -->
	<Toasts {feedback} showJob={Boolean(backfill.job)} error={session.error && session.error !== dismissedError && session.connection !== 'reconnecting' ? session.error : undefined} ondismisserror={() => (dismissedError = session.error)} >
		{#snippet job()}
			{#if jobBarHost.once(Boolean(backfill.job)) && backfill.job}{@const JobBar = jobBarHost.component!}<JobBar job={backfill.job} oncancel={() => backfill.cancel()} ondismiss={() => backfill.dismiss()} onretention={() => { backfill.dismiss(); showHistoryPreferences(); }} />{/if}
		{/snippet}
	</Toasts>
</AppShell>
{/if}
