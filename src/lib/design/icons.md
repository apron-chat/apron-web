# Icons in use

Every icon Apron draws, all of them [lucide](https://lucide.dev/icons/)’s, and where. Before adding one, look here for
one that already means the same thing. Written by `src/lib/design/components/Icons.test.ts`, which fails while this
is out of date: `npx vitest run src/lib/design/components/Icons.test.ts -u` rewrites it.

| Icon | Used in |
|---|---|
| `a-arrow-down` | design/components/DocViewer.svelte |
| `a-arrow-up` | design/components/DocViewer.svelte |
| `arrow-down` | design/components/JumpBar.svelte |
| `at-sign` | design/components/ProfileCard.svelte |
| `bell` | components/NotifyPrompt.svelte<br>design/components/RoomHeader.svelte |
| `bell-off` | components/PauseNotifications.svelte<br>design/components/AddedBanner.svelte<br>design/components/ProfileBar.svelte<br>design/components/RoomHeader.svelte<br>design/components/RoomRow.svelte<br>design/components/SearchPanel.svelte |
| `bold` | components/FormatToolbar.svelte |
| `check` | /src/routes/+page.svelte<br>design/components/CopyButton.svelte<br>design/components/Icons.svelte<br>design/components/PeoplePicker.svelte |
| `chevron-down` | design/components/ConnectHeader.svelte<br>design/components/MenuButton.svelte<br>design/components/SidebarHead.svelte<br>design/components/ThreadDescription.svelte |
| `chevron-left` | /src/routes/+page.svelte<br>design/components/MediaViewer.svelte<br>design/components/RoomHeader.svelte |
| `chevron-right` | design/components/MediaViewer.svelte<br>design/components/MenuButton.svelte<br>design/components/SidebarHead.svelte |
| `chevron-up` | design/components/ConnectHeader.svelte<br>design/components/DescriptionSheet.svelte |
| `circle-alert` | design/components/PendingCounts.svelte<br>design/components/PendingMarks.svelte |
| `circle-dashed` | design/components/PendingMarks.svelte |
| `clock` | design/components/PendingMarks.svelte<br>design/components/RateLimitNotice.svelte |
| `cloud-off` | components/OfflineBanner.svelte<br>design/components/ProfileBar.svelte |
| `code` | components/FormatToolbar.svelte |
| `copy` | design/components/CopyButton.svelte<br>design/components/Icons.svelte<br>design/components/ProfileCard.svelte |
| `corner-down-right` | design/apron.css .ap-linkchip-thread<br>design/components/LinkCard.svelte<br>design/components/SearchPanel.svelte<br>design/components/ThreadLines.svelte |
| `download` | design/components/DocViewer.svelte |
| `ellipsis` | components/InstallPrompt.svelte<br>design/components/FoldPill.svelte<br>design/components/MessageActions.svelte<br>design/components/RoomHeader.svelte |
| `ellipsis-vertical` | components/InstallPrompt.svelte |
| `external-link` | design/components/ConnectPage.svelte<br>design/components/EmbedTerminal.svelte<br>design/components/MediaViewer.svelte<br>design/components/SignInForm.svelte |
| `eye` | design/components/EmbedTerminal.svelte |
| `eye-off` | components/FormatToolbar.svelte |
| `file` | design/components/AttachmentTile.svelte<br>design/components/EmbedUpload.svelte |
| `file-down` | design/components/Composer.svelte |
| `file-x` | design/components/EmbedUpload.svelte |
| `globe` | design/apron.css a.ap-linkchip-elsewhere<br>design/components/Avatar.svelte<br>design/components/RoomRow.svelte |
| `hash` | design/apron.css .ap-linkchip-room<br>design/components/LinkCard.svelte<br>design/components/SearchPanel.svelte |
| `hourglass` | design/components/Composer.svelte |
| `house-plus` | components/InstallPrompt.svelte |
| `image` | design/apron.css .ap-media-ask-image |
| `italic` | components/FormatToolbar.svelte |
| `keyboard` | design/components/RoomHeader.svelte |
| `link` | components/FormatToolbar.svelte<br>design/components/AttachmentTile.svelte<br>design/components/Icons.svelte<br>design/components/RoomHeader.svelte |
| `list` | components/FormatToolbar.svelte |
| `list-checks` | components/EditorsPrompt.svelte<br>components/FormatToolbar.svelte |
| `list-ordered` | components/FormatToolbar.svelte |
| `lock` | design/components/LinkCard.svelte<br>design/components/Message.svelte<br>design/components/PrivateIntro.svelte<br>design/components/RoomHeader.svelte<br>design/components/RoomRow.svelte<br>design/components/SearchPanel.svelte<br>design/components/ThreadMarker.svelte |
| `log-in` | components/ConnectionNotice.svelte<br>design/components/RoomRow.svelte |
| `log-out` | design/components/AddedBanner.svelte<br>design/components/RoomHeader.svelte<br>design/components/RoomRow.svelte |
| `maximize-2` | design/components/Composer.svelte<br>design/components/EmbedTerminal.svelte |
| `message-circle` | design/components/MemberList.svelte<br>design/components/ProfileCard.svelte |
| `message-square` | design/apron.css .ap-linkchip-message<br>design/components/LinkCard.svelte |
| `message-square-plus` | design/components/Icons.svelte |
| `mic` | design/components/Composer.svelte |
| `minimize-2` | design/components/Composer.svelte |
| `music` | design/apron.css .ap-media-ask-audio |
| `panel-left` | design/components/PanelToggle.svelte |
| `panel-right` | design/components/PanelToggle.svelte |
| `paperclip` | design/components/Composer.svelte |
| `pause` | design/components/AudioPlayer.svelte<br>design/components/EmbedUpload.svelte |
| `pencil` | design/components/AttachmentTile.svelte<br>design/components/Composer.svelte<br>design/components/Icons.svelte<br>design/components/RoomHeader.svelte<br>design/components/ThreadDescription.svelte |
| `play` | design/components/AudioPlayer.svelte<br>design/components/EmbedUpload.svelte |
| `plus` | components/ProfilePreferences.svelte<br>design/components/MemberList.svelte<br>design/components/RoomForm.svelte<br>design/components/RoomItem.svelte<br>design/components/SidebarSection.svelte |
| `refresh-cw` | components/UpdateNotice.svelte |
| `reply` | design/components/Composer.svelte<br>design/components/Icons.svelte |
| `rotate-cw` | components/ConnectionNotice.svelte |
| `search` | design/components/RoomHeader.svelte<br>design/components/SearchPanel.svelte |
| `settings` | design/components/ProfileBar.svelte |
| `share` | components/InstallPrompt.svelte |
| `smile` | design/components/Composer.svelte |
| `smile-plus` | design/components/Icons.svelte<br>design/components/ReactionBar.svelte |
| `square` | components/JobBar.svelte<br>design/components/Composer.svelte |
| `square-check-big` | design/components/Icons.svelte |
| `square-code` | components/FormatToolbar.svelte |
| `square-plus` | components/InstallPrompt.svelte |
| `star` | design/components/ConnectPage.svelte |
| `strikethrough` | components/FormatToolbar.svelte |
| `text-align-start` | design/components/DescriptionSheet.svelte<br>design/components/RoomHeader.svelte<br>design/components/ThreadDescription.svelte<br>design/components/ThreadLines.svelte |
| `text-quote` | components/FormatToolbar.svelte |
| `timer-reset` | design/components/PendingMarks.svelte |
| `trash` | design/components/Icons.svelte<br>design/components/PendingMenu.svelte |
| `triangle-alert` | design/components/ProfileCard.svelte |
| `unlink` | design/components/Icons.svelte |
| `user-minus` | design/components/MemberList.svelte |
| `user-plus` | components/MentionAddLine.svelte<br>design/components/ProfileCard.svelte |
| `user-round` | design/components/MemberList.svelte |
| `users` | design/components/MentionPicker.svelte<br>design/components/PeoplePicker.svelte<br>design/components/RoomHeader.svelte |
| `video` | design/apron.css .ap-media-ask-video |
| `wrap-text` | design/components/DocViewer.svelte |
| `x` | components/MessageField.svelte<br>design/components/AttachmentTile.svelte<br>design/components/Composer.svelte<br>design/components/ConnectPage.svelte<br>design/components/CopyButton.svelte<br>design/components/Dialog.svelte<br>design/components/DismissButton.svelte<br>design/components/EmbedRemove.svelte<br>design/components/EmbedTerminal.svelte<br>design/components/Message.svelte<br>design/components/PeoplePicker.svelte<br>design/components/RoomForm.svelte<br>design/components/RoomHeader.svelte<br>design/components/TerminalViewer.svelte<br>design/components/ThreadDescription.svelte<br>design/components/ViewerDialog.svelte |
