const thoughtsContainer = document.getElementById('thoughts');
const searchInput = document.getElementById('search');
const emptyState = document.getElementById('empty');
const reader = document.getElementById('thought-reader');
const readerContent = document.getElementById('reader-content');
const closeReader = document.getElementById('close-reader');
let opener;

const thoughts = [...spiritualThoughts].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
const showAllThoughts = document.documentElement.dataset.thoughtsMode === 'all';

function currentMountainDate() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Denver',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const value = (type) => parts.find((part) => part.type === type)?.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

// `data-semester` names an archived semester (e.g. "fall-2026"). Without it the page
// shows the current semester: the latest one that has started.
const requestedSemester = document.documentElement.dataset.semester;
const semester = typeof stat121Semesters === 'undefined' ? null
  : stat121Semesters.find((item) => item.slug === requestedSemester) || stat121SemesterFor(currentMountainDate());
const inSemester = (thought) => !semester || !thought.date || stat121SemesterFor(thought.date) === semester;

const availableThoughts = showAllThoughts
  ? thoughts
  : thoughts.filter((thought) => inSemester(thought) && (!thought.date || thought.date <= currentMountainDate()));

const semesterLabel = document.getElementById('semester-label');
if (semesterLabel && semester && !showAllThoughts) semesterLabel.textContent = semester.name;

function formatDate(date) {
  if (!date) return '';
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    .format(new Date(`${date}T12:00:00`));
}

function appendMarkedText(element, value) {
  for (const part of value.split(/(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*]+\*\*|\*[^*]+\*)/g)) {
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (link) {
      const anchor = document.createElement('a');
      anchor.href = link[2];
      anchor.target = '_blank';
      anchor.rel = 'noreferrer';
      anchor.textContent = link[1];
      element.append(anchor);
    } else if (part.startsWith('**') && part.endsWith('**')) {
      const bold = document.createElement('strong');
      bold.className = 'user-bold';
      bold.textContent = part.slice(2, -2);
      element.append(bold);
    } else if (part.startsWith('*') && part.endsWith('*')) {
      const emphasis = document.createElement('em');
      emphasis.textContent = part.slice(1, -1);
      element.append(emphasis);
    } else {
      element.append(document.createTextNode(part));
    }
  }
}

function appendSection(container, section) {
  const parts = section.split(/(\{[^{}]+\})/g);

  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (!part.trim()) continue;

    const isQuote = part.startsWith('{') && part.endsWith('}');
    const text = document.createElement(isQuote ? 'blockquote' : 'p');
    if (isQuote) text.append('“');
    appendMarkedText(text, isQuote ? part.slice(1, -1) : part);
    if (isQuote) {
      text.append('”');
      const followingPunctuation = parts[index + 1]?.match(/^\s*[,.;:!?]+/);
      if (followingPunctuation) {
        text.append(followingPunctuation[0].trim());
        parts[index + 1] = parts[index + 1].slice(followingPunctuation[0].length);
      }
    }
    container.append(text);
  }
}

function createThought(thought, isReader = false) {
  const article = document.createElement('article');
  article.className = isReader ? 'reader-thought' : 'thought-card';
  const content = isReader ? document.createElement('div') : article;
  if (isReader) content.className = 'reader-copy';

  if (thought.image && !(isReader && thought.video)) {
    const image = document.createElement('img');
    image.className = 'thought-image';
    image.src = `${document.documentElement.dataset.thoughtsAssetBase || ''}${thought.image}`;
    image.alt = thought.imageAlt || '';
    if (!isReader && thought.imagePosition) image.style.objectPosition = thought.imagePosition;
    if (isReader && thought.readerImageFit) image.style.objectFit = thought.readerImageFit;
    image.loading = 'lazy';
    if (isReader && thought.revealImage) {
      const reveal = document.createElement('button');
      reveal.type = 'button';
      reveal.className = 'thought-image-reveal';
      reveal.setAttribute('aria-label', 'Reveal second photo');
      reveal.title = 'Click to reveal second photo';
      reveal.append(image);
      reveal.addEventListener('click', () => {
        image.src = `${document.documentElement.dataset.thoughtsAssetBase || ''}${thought.revealImage}`;
        image.alt = thought.revealImageAlt || '';
        reveal.replaceWith(image);
      }, { once: true });
      article.append(reveal);
    } else {
      article.append(image);
    }
  }

  const metadata = document.createElement('p');
  metadata.className = 'thought-date';
  metadata.textContent = formatDate(thought.date) || 'Spiritual thought';
  content.append(metadata);

  const title = document.createElement('h3');
  if (thought.sourceUrl && isReader) {
    const source = document.createElement('a');
    source.href = thought.sourceUrl;
    source.target = '_blank';
    source.rel = 'noreferrer';
    source.textContent = thought.title;
    title.append(source);
  } else {
    title.textContent = thought.title;
  }
  content.append(title);

  if (thought.author) {
    const author = document.createElement('p');
    author.className = 'thought-author';
    author.textContent = thought.author;
    content.append(author);
  }

  if (thought.sourceUrl && isReader) {
    const sourceNote = document.createElement('p');
    sourceNote.className = 'source-note';
    sourceNote.textContent = thought.sourceLabel || 'Source';
    content.append(sourceNote);
  }

  if (isReader && thought.note) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = thought.note;
    content.append(note);
  }

  if (thought.video) {
    if (isReader) {
      article.classList.add('reader-video');
      const frame = document.createElement('iframe');
      const url = new URL(`https://www.youtube-nocookie.com/embed/${thought.video.id}`);
      if (thought.video.start != null) url.searchParams.set('start', thought.video.start);
      if (thought.video.end != null) url.searchParams.set('end', thought.video.end);
      url.searchParams.set('rel', '0');
      frame.src = url.href;
      frame.title = thought.title;
      frame.className = 'thought-video';
      frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
      frame.allowFullscreen = true;
      content.append(frame);
    }
  }

  if (isReader && thought.sections?.length) {
    const body = document.createElement('div');
    body.className = 'thought-body';
    for (const section of thought.sections) {
      appendSection(body, section);
    }
    if (thought.video) {
      const details = document.createElement('details');
      details.className = 'video-transcript';
      const summary = document.createElement('summary');
      summary.textContent = 'Read the selected passage';
      details.append(summary, body);
      content.append(details);
    } else {
      content.append(body);
    }
  }

  if (isReader && thought.passages?.length) {
    const body = document.createElement('div');
    body.className = 'thought-body';
    for (const passage of thought.passages) {
      const group = document.createElement('section');
      const heading = document.createElement('h4');
      const source = document.createElement('a');
      source.href = passage.sourceUrl;
      source.target = '_blank';
      source.rel = 'noreferrer';
      source.textContent = passage.title;
      heading.append(source);
      group.append(heading);
      const attribution = document.createElement('p');
      attribution.className = 'source-note';
      attribution.textContent = passage.sourceLabel;
      group.append(attribution);
      for (const section of passage.sections) appendSection(group, section);
      if (passage.revealOnClick) {
        group.hidden = true;
        const reveal = document.createElement('button');
        reveal.type = 'button';
        reveal.className = 'passage-reveal';
        reveal.textContent = '↓';
        reveal.setAttribute('aria-label', 'Reveal hymn');
        reveal.title = 'Reveal hymn';
        reveal.setAttribute('aria-expanded', 'false');
        reveal.addEventListener('click', () => {
          group.hidden = false;
          reveal.remove();
          group.tabIndex = -1;
          group.focus({ preventScroll: true });
        });
        body.append(reveal);
      }
      body.append(group);
    }
    content.append(body);
  }

  if (isReader) article.append(content);

  if (!isReader) {
    article.tabIndex = 0;
    article.setAttribute('role', 'button');
    article.setAttribute('aria-label', `Read ${thought.title} full screen`);
    article.addEventListener('click', () => openReader(thought, article));
    article.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openReader(thought, article);
      }
    });
  }

  return article;
}

function openReader(thought, card) {
  opener = card;
  readerContent.replaceChildren(createThought(thought, true));
  reader.showModal();
  closeReader.focus();
}

function closeReaderView() {
  reader.close();
  readerContent.replaceChildren();
}

function render() {
  const query = searchInput.value.trim().toLowerCase();
  const matchingThoughts = availableThoughts.filter((thought) =>
    [thought.title, thought.author, thought.sourceLabel, thought.note, ...(thought.sections || []),
      ...(thought.passages || []).flatMap((passage) =>
        [passage.title, passage.sourceLabel, ...passage.sections])]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(query)
  );

  thoughtsContainer.replaceChildren(...matchingThoughts.map((thought) => createThought(thought)));
  emptyState.hidden = matchingThoughts.length > 0;

  if (!emptyState.hidden) {
    const heading = emptyState.querySelector('h2');
    const detail = emptyState.querySelector('p:last-child');
    if (query) {
      emptyState.querySelector('.eyebrow').textContent = 'Try again';
      heading.textContent = 'No thoughts match that search.';
      detail.textContent = 'Try a different word, or clear the search to see every thought.';
    } else {
      emptyState.querySelector('.eyebrow').textContent = 'More to come';
      heading.textContent = 'No thoughts have been shared yet.';
      detail.textContent = 'Check back after our next class.';
    }
  }
}

searchInput.addEventListener('input', render);
closeReader.addEventListener('click', closeReaderView);
reader.addEventListener('click', (event) => {
  if (event.target === reader) closeReaderView();
});
reader.addEventListener('close', () => {
  readerContent.replaceChildren();
  opener?.focus();
});
render();
