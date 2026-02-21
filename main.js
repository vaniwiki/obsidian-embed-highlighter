/*
 * Embed Highlighter Plugin for Obsidian
 * Highlights text within embedded notes using various syntax methods.
 *
 * Supported syntax:
 * 1. Embed title: ![[path|text to highlight]]
 * 2. Inline code: `hi:text to highlight`
 * 3. Data-hi span: <span data-hi="text"></span>
 * 4. Paragraph numbers: ![[path#purport|p1,3,6-7]]
 *
 * Features:
 * - Case-insensitive matching
 * - Italics-agnostic (matches text regardless of <em>/<i> tags)
 * - Range highlighting: "start phrase...end phrase"
 * - Multiple highlights: separate with ;; or ::
 */

const DEBUG = false;
const log = (...args) => DEBUG && console.log('[EmbedHighlighter]', ...args);

/**
 * Helper: Find DOM nodes for a text position range using TreeWalker
 */
const findTextPositionNodes = (block, startPos, endPos) => {
	const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false);
	let currentPos = 0;
	let startNode = null, endNode = null;
	let startOffset = 0, endOffset = 0;

	while (walker.nextNode()) {
		const node = walker.currentNode;
		const nodeLen = node.textContent.length;

		if (!startNode && currentPos + nodeLen > startPos) {
			startNode = node;
			startOffset = startPos - currentPos;
		}

		if (startNode && currentPos + nodeLen >= endPos) {
			endNode = node;
			endOffset = endPos - currentPos;
			break;
		}

		currentPos += nodeLen;
	}

	if (startNode && endNode) {
		return { startNode, startOffset, endNode, endOffset };
	}
	return null;
};

/**
 * Helper: Create a highlight mark element around a range
 */
const wrapRangeWithMark = (startNode, startOffset, endNode, endOffset, fallbackBlock = null) => {
	try {
		const range = document.createRange();
		range.setStart(startNode, startOffset);
		range.setEnd(endNode, endOffset);

		const mark = document.createElement('mark');
		mark.className = 'embed-highlight';
		range.surroundContents(mark);
		return true;
	} catch (e) {
		try {
			const range = document.createRange();
			range.setStart(startNode, startOffset);
			range.setEnd(endNode, endOffset);

			const mark = document.createElement('mark');
			mark.className = 'embed-highlight';
			mark.appendChild(range.extractContents());
			range.insertNode(mark);
			return true;
		} catch (e2) {
			if (fallbackBlock) {
				fallbackBlock.classList.add('embed-highlight-wrap');
				return true;
			}
			return false;
		}
	}
};

/**
 * Simple and robust text highlighter using Range API
 */
const highlightText = (element, searchText) => {
	if (!searchText || !element) return false;

	if (element.querySelector('.embed-highlight')) {
		log('Already highlighted, skipping:', searchText.substring(0, 40));
		return true;
	}

	let search = searchText.trim()
		.replace(/[_*]+([^_*]+)[_*]+/g, '$1')
		.replace(/[_*]/g, '');

	if (search.length < 10) {
		log('Search text too short:', search);
		return false;
	}

	const blocks = element.querySelectorAll('p, li, blockquote, .markdown-preview-section > div');
	let found = false;

	for (const block of blocks) {
		if (block.querySelector('.embed-highlight')) continue;

		const blockText = block.textContent || '';
		const searchLower = search.toLowerCase();
		const blockTextLower = blockText.toLowerCase();

		const startPos = blockTextLower.indexOf(searchLower);
		if (startPos === -1) continue;

		const endPos = startPos + search.length;
		const nodes = findTextPositionNodes(block, startPos, endPos);

		if (nodes) {
			const success = wrapRangeWithMark(
				nodes.startNode, nodes.startOffset,
				nodes.endNode, nodes.endOffset,
				block
			);
			if (success) {
				found = true;
				log('Highlighted:', search.substring(0, 40));
			}
		}
	}

	if (!found) {
		const content = element.querySelector('.markdown-embed-content, .markdown-rendered');
		if (content) {
			const searchWords = search.toLowerCase().split(/\s+/).filter(w => w.length > 4);
			if (searchWords.length > 0) {
				const firstWord = searchWords[0];
				const paras = content.querySelectorAll('p');

				for (const para of paras) {
					if (para.textContent.toLowerCase().includes(firstWord)) {
						para.classList.add('embed-highlight-wrap');
						log('Highlighted paragraph containing:', firstWord);
						found = true;
						break;
					}
				}
			}
		}
	}

	return found;
};

/**
 * Find the preceding embed for a code element
 */
const findPrecedingEmbed = (codeElement) => {
	let container = codeElement.parentElement;
	let sibling = container?.previousElementSibling;

	while (sibling) {
		if (sibling.classList?.contains('internal-embed')) {
			return sibling;
		}
		const embed = sibling.querySelector?.('.internal-embed');
		if (embed) {
			return embed;
		}
		sibling = sibling.previousElementSibling;
	}

	const parent = container?.parentElement;
	if (parent) {
		let parentSibling = parent.previousElementSibling;
		while (parentSibling) {
			if (parentSibling.classList?.contains('internal-embed')) {
				return parentSibling;
			}
			const embed = parentSibling.querySelector?.('.internal-embed');
			if (embed) {
				return embed;
			}
			parentSibling = parentSibling.previousElementSibling;
		}
	}

	return null;
};

/**
 * Highlight specific paragraphs by number
 */
const highlightParagraphs = (element, spec) => {
	if (element.querySelector('.embed-highlight, .embed-highlight-wrap')) {
		log('Already highlighted, skipping paragraphs');
		return true;
	}

	let purportSection = null;
	const headings = element.querySelectorAll('h2, h3, h4, .heading');
	for (const h of headings) {
		if (h.textContent.trim().toLowerCase() === 'purport') {
			purportSection = h;
			break;
		}
	}

	const allParas = element.querySelectorAll('p');
	let paras;

	if (purportSection) {
		paras = Array.from(allParas).filter(p => {
			if (p.closest('blockquote')) return false;
			return purportSection.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING;
		});
	} else {
		paras = Array.from(allParas).filter(p => !p.closest('blockquote'));
	}

	if (paras.length === 0) return false;

	let found = false;
	const parasToHighlight = new Set();

	const parts = spec.split(',');
	for (const part of parts) {
		const trimmed = part.trim().replace(/^p/i, '');
		if (trimmed.includes('-')) {
			const [start, end] = trimmed.split('-').map(n => parseInt(n.trim().replace(/^p/i, '')));
			if (!isNaN(start) && !isNaN(end)) {
				for (let i = start; i <= end; i++) {
					parasToHighlight.add(i);
				}
			}
		} else {
			const num = parseInt(trimmed);
			if (!isNaN(num)) {
				parasToHighlight.add(num);
			}
		}
	}

	for (const paraNum of parasToHighlight) {
		const index = paraNum - 1;
		if (index >= 0 && index < paras.length) {
			paras[index].classList.add('embed-highlight-wrap');
			found = true;
		}
	}

	if (found) {
		log('Highlighted paragraphs:', Array.from(parasToHighlight).join(', '));
	}

	return found;
};

/**
 * Highlight a range of text from start phrase to end phrase
 */
const highlightRange = (element, startPhrase, endPhrase) => {
	if (element.querySelector('.embed-highlight')) {
		log('Already highlighted, skipping range');
		return true;
	}

	const blocks = element.querySelectorAll('p, li, blockquote, .markdown-preview-section > div');
	const startLower = startPhrase.toLowerCase().trim();
	const endLower = endPhrase.toLowerCase().trim();
	let found = false;

	for (const block of blocks) {
		const blockText = block.textContent || '';
		const blockTextLower = blockText.toLowerCase();

		const startPos = blockTextLower.indexOf(startLower);
		if (startPos === -1) continue;

		const endPhraseStart = blockTextLower.indexOf(endLower, startPos);
		if (endPhraseStart === -1) continue;
		const endPos = endPhraseStart + endPhrase.length;

		const nodes = findTextPositionNodes(block, startPos, endPos);

		if (nodes) {
			const success = wrapRangeWithMark(
				nodes.startNode, nodes.startOffset,
				nodes.endNode, nodes.endOffset,
				block
			);
			if (success) {
				found = true;
				log('Highlighted range:', startPhrase.substring(0, 20), '...', endPhrase.substring(0, 20));
			}
			break;
		}
	}

	return found;
};

/**
 * Process a highlight instruction
 */
const processHighlightInstruction = (embed, instruction) => {
	const phrases = instruction.split(/;;|::|\|/);

	for (const phrase of phrases) {
		const trimmed = phrase.trim();
		if (!trimmed) continue;

		const paraMatch = trimmed.match(/^p(\d+(?:-\d+)?(?:,\s*\d+(?:-\d+)?)*)$/i);
		if (paraMatch) {
			highlightParagraphs(embed, paraMatch[1]);
			continue;
		}

		if (trimmed.includes('...')) {
			const parts = trimmed.split('...');
			if (parts.length === 2 && parts[0].trim() && parts[1].trim()) {
				highlightRange(embed, parts[0].trim(), parts[1].trim());
				continue;
			}
		}

		highlightText(embed, trimmed);
	}
};

/**
 * Process all highlight markers in a container
 */
const processHighlights = (container) => {
	if (!container) {
		container = document.body;
	}

	// Method 0: Embeds with custom titles (alt attribute)
	const embedsWithTitles = container.querySelectorAll('.internal-embed[alt]');
	let embedTitleCount = 0;

	for (const embed of embedsWithTitles) {
		if (embed.dataset.hiTitleProcessed) continue;

		const altText = embed.getAttribute('alt');
		if (!altText) continue;

		const src = embed.getAttribute('src') || '';
		const isParagraphSyntax = altText.match(/^p\d+(?:-\d+)?(?:,\s*\d+(?:-\d+)?)*$/i);
		const isDefaultTitle = altText === src ||
			altText.match(/^[A-Z]{2,3}\s+\d+\.\d+\.\d+/i) ||
			altText.match(/^(Bg|SB|Cc|Iso|Nod|Noi)\./i) ||
			(!isParagraphSyntax && altText.length < 20);

		if (isDefaultTitle) continue;

		embed.dataset.hiTitleProcessed = 'true';
		embedTitleCount++;

		log('Found embed with title:', altText.substring(0, 60));

		const attemptHighlight = (retries = 5) => {
			if (embed.querySelector('.embed-highlight, .embed-highlight-wrap')) {
				return;
			}

			const hasContent = embed.querySelector('.markdown-embed-content') ||
				embed.querySelector('.markdown-rendered') ||
				embed.querySelector('p');

			if (hasContent) {
				processHighlightInstruction(embed, altText);
			} else if (retries > 0) {
				setTimeout(() => attemptHighlight(retries - 1), 300);
			}
		};

		attemptHighlight();
	}

	// Method 1: Inline code elements with hi: prefix
	const codeElements = container.querySelectorAll('code');

	for (const code of codeElements) {
		const text = code.textContent.trim();
		if (!text.startsWith('hi:')) continue;

		if (code.dataset.hiProcessed) continue;
		code.dataset.hiProcessed = 'true';

		const highlightInstruction = text.substring(3).trim();
		const embed = findPrecedingEmbed(code);

		if (embed) {
			processHighlightInstruction(embed, highlightInstruction);
			code.style.display = 'none';
			log('Processed inline code marker');
		}
	}

	// Method 2: Spans with data-hi attribute
	const dataHiSpans = container.querySelectorAll('span[data-hi]');

	for (const span of dataHiSpans) {
		if (span.dataset.hiProcessed) continue;
		span.dataset.hiProcessed = 'true';

		const highlightInstruction = span.dataset.hi;
		if (!highlightInstruction) continue;

		const embed = findPrecedingEmbed(span);

		if (embed) {
			processHighlightInstruction(embed, highlightInstruction);
		}
	}

	// Method 3: Hidden hi-data spans (legacy)
	const markers = container.querySelectorAll('span.hi-data[hidden]');

	for (const marker of markers) {
		if (marker.dataset.hiProcessed) continue;
		marker.dataset.hiProcessed = 'true';

		const highlightInstruction = marker.textContent.trim();
		const embed = findPrecedingEmbed(marker);

		if (embed) {
			processHighlightInstruction(embed, highlightInstruction);
		}
	}

	if (embedTitleCount > 0) {
		log('Processed', embedTitleCount, 'embed titles');
	}
};

/**
 * Inject CSS styles for highlights
 */
const injectStyles = () => {
	if (document.getElementById('embed-highlighter-styles')) return;

	const style = document.createElement('style');
	style.id = 'embed-highlighter-styles';
	style.textContent = `
		mark.embed-highlight {
			background-color: rgba(255, 230, 0, 0.35);
			color: inherit;
			padding: 0.1em 0.2em;
			border-radius: 2px;
		}

		.theme-dark mark.embed-highlight {
			background-color: rgba(255, 200, 0, 0.25);
		}

		.embed-highlight-wrap {
			background-color: rgba(255, 230, 0, 0.35);
			padding: 0.1em 0.2em;
			border-radius: 2px;
		}

		.theme-dark .embed-highlight-wrap {
			background-color: rgba(255, 200, 0, 0.25);
		}
	`;
	document.head.appendChild(style);
};

/**
 * Obsidian Plugin Class
 */
class EmbedHighlighterPlugin extends require('obsidian').Plugin {
	async onload() {
		console.log('Loading Embed Highlighter plugin');

		// Inject styles
		injectStyles();

		// Process highlights after layout is ready
		this.app.workspace.onLayoutReady(() => {
			this.processAllViews();
		});

		// Process on file open
		this.registerEvent(
			this.app.workspace.on('file-open', () => {
				setTimeout(() => this.processAllViews(), 300);
				setTimeout(() => this.processAllViews(), 800);
			})
		);

		// Process on layout change
		this.registerEvent(
			this.app.workspace.on('layout-change', () => {
				setTimeout(() => this.processAllViews(), 300);
			})
		);

		// Process on active leaf change
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', () => {
				setTimeout(() => this.processAllViews(), 300);
				setTimeout(() => this.processAllViews(), 800);
			})
		);

		// Observer for dynamically loaded embeds
		this.observer = new MutationObserver((mutations) => {
			let hasNewContent = false;
			for (const mutation of mutations) {
				if (mutation.addedNodes.length) {
					hasNewContent = Array.from(mutation.addedNodes).some(node =>
						node.nodeType === 1 && (
							node.classList?.contains('internal-embed') ||
							node.querySelector?.('.internal-embed') ||
							node.querySelector?.('code')
						)
					);
					if (hasNewContent) break;
				}
			}
			if (hasNewContent) {
				setTimeout(() => this.processAllViews(), 300);
			}
		});

		this.observer.observe(document.body, { childList: true, subtree: true });

		// Add command to manually process highlights
		this.addCommand({
			id: 'process-highlights',
			name: 'Process embed highlights',
			callback: () => {
				this.processAllViews();
				new (require('obsidian').Notice)('Embed highlights processed');
			}
		});
	}

	processAllViews() {
		// Process all markdown views
		this.app.workspace.iterateAllLeaves((leaf) => {
			const view = leaf.view;
			if (view.getViewType() === 'markdown') {
				const container = view.containerEl;
				if (container) {
					processHighlights(container);
				}
			}
		});

		// Also process the whole document for any embeds
		processHighlights(document.body);
	}

	onunload() {
		console.log('Unloading Embed Highlighter plugin');
		if (this.observer) {
			this.observer.disconnect();
		}
		// Remove injected styles
		const style = document.getElementById('embed-highlighter-styles');
		if (style) {
			style.remove();
		}
	}
}

module.exports = EmbedHighlighterPlugin;
