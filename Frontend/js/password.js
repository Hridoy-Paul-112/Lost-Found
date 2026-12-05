// Same rule as the server: 6+ characters with a letter, a number and a special character.
export const passwordChecks = [
  ['length', 'At least 6 characters', (v) => v.length >= 6],
  ['letter', 'A letter', (v) => /\p{L}/u.test(v)],
  ['number', 'A number', (v) => /\p{N}/u.test(v)],
  ['special', 'A special character (for example ! @ # $)', (v) => /[^\p{L}\p{N}\s]/u.test(v)],
];

export const passwordProblem = (value) => (passwordChecks.every(([, , test]) => test(value))
  ? ''
  : 'Password needs 6+ characters with a letter, a number and a special character.');

// Fills `list` with a checklist that updates while the person types.
export function attachPasswordRules(input, list) {
  const items = passwordChecks.map(([key, label]) => {
    const li = document.createElement('li');
    li.dataset.key = key;
    li.textContent = label;
    list.append(li);
    return li;
  });
  const update = () => passwordChecks.forEach(([, , test], i) => items[i].classList.toggle('ok', test(input.value)));
  input.addEventListener('input', update);
  update();
}
