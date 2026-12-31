<script lang="ts">
	import { getVersion } from '@tauri-apps/api/app';
	import Dialog from './Dialog.svelte';
	import iconUrl from '../../assets/icon.png';
	import { settings } from '../stores/settings.svelte.js';
	import { t } from '../utils/i18n.js';
	import { openExternal, REPOSITORY_URL, WEBSITE_URL } from '../utils/links.js';

	let { show = false, onclose } = $props<{ show?: boolean; onclose: () => void }>();

	let appVersion = $state('');

	$effect(() => {
		if (!show) return;
		getVersion().then((v) => (appVersion = v)).catch(console.error);
	});

	function handleOpen(dialogEl: HTMLDivElement) {
		dialogEl.querySelector<HTMLElement>('.close')?.focus();
	}
</script>

<Dialog {show} width="360px" ariaLabelledby="about-title" {onclose} onopen={handleOpen}>
	<div class="about-body">
		<img src={iconUrl} alt="" width="64" height="64" />
		<h1 id="about-title">Aonimark</h1>
		{#if appVersion}
			<p class="muted">v{appVersion}</p>
		{/if}
		<p>Jorge Andrés Brugger · ideaworks</p>

		<dl>
			<dt>{t('about.website', settings.language)}</dt>
			<dd>
				<button class="link" onclick={() => openExternal(WEBSITE_URL)}>ideaworks.com.ar/software/aonimark</button>
			</dd>
			<dt>{t('about.repository', settings.language)}</dt>
			<dd>
				<button class="link" onclick={() => openExternal(REPOSITORY_URL)}>github.com/jabrugger/Aonimark</button>
			</dd>
			<dt>{t('about.license', settings.language)}</dt>
			<!-- The notices are quoted from LICENSE and are not translated. -->
			<dd>
				BSD 3-Clause License<br />
				Copyright (c) 2023, Alec Ames<br />
				Copyright (c) 2026, Jorge Andrés Brugger
			</dd>
		</dl>
	</div>

	<div class="about-footer">
		<button class="close" onclick={onclose}>{t('common.close', settings.language)}</button>
	</div>
</Dialog>

<style>
	.about-body {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 24px 24px 16px;
		overflow-y: auto;
		text-align: center;
		font-size: 13px;
		user-select: text;
		-webkit-user-select: text;
	}

	h1 {
		margin: 12px 0 0;
		font-size: 18px;
		font-weight: 600;
	}

	p {
		margin: 4px 0 0;
	}

	.muted,
	dt {
		color: var(--color-fg-muted);
	}

	dl {
		margin: 8px 0 0;
	}

	dt {
		margin-top: 12px;
		font-size: 11px;
	}

	dd {
		margin: 2px 0 0;
		line-height: 1.5;
	}

	.link {
		background: transparent;
		border: none;
		padding: 0;
		font: inherit;
		color: var(--color-accent-fg);
		cursor: pointer;
	}

	.link:hover {
		text-decoration: underline;
	}

	.about-footer {
		display: flex;
		justify-content: flex-end;
		padding: 12px 16px;
		border-top: 1px solid var(--color-border-default);
	}

	.close {
		padding: 6px 16px;
		border-radius: 6px;
		border: 1px solid var(--color-border-default);
		background: transparent;
		color: var(--color-fg-default);
		font: inherit;
		font-size: 13px;
		cursor: pointer;
	}

	.close:hover {
		background: var(--color-neutral-muted);
	}
</style>
