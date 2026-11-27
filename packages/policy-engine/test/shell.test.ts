import { describe, expect, it } from 'vitest';
import { assessGitUsage, assessShellCommand, shellWriteTargets } from '../src/shell.js';

describe('assessGitUsage', () => {
  it.each([
    ['git status', 'bash'],
    ['git diff --stat', 'bash'],
    ['git log --oneline -5 | head -3', 'bash'],
    ['git -C ../other show HEAD:README.md', 'bash'],
    ['git branch --show-current', 'powershell'],
    ['git config --get user.name', 'bash'],
    ['git diff > changes.patch', 'bash'],
    ['ls .git', 'bash'],
    ['cat .github/workflows/ci.yml', 'bash'],
    ['npm test', 'bash'],
    ['gh pr view 12', 'bash'],
    ['gh --version', 'bash'],
    ['git --no-optional-locks status --short', 'bash'],
    ['git -P log --oneline', 'powershell'],
  ] as const)('%s does not change Git state', (command, dialect) => {
    expect(assessGitUsage(command, dialect)).toMatchObject({ mutating: false });
  });

  it.each([
    ['git commit -m x', 'not read-only'],
    ['git push', 'not read-only'],
    ['git add .', 'not read-only'],
    ['git fetch origin', 'not read-only'],
    ['git pull', 'not read-only'],
    ['git stash', 'not read-only'],
    ['git switch -c feature', 'not read-only'],
    ['git restore src', 'not read-only'],
    ['git tag v1', 'not read-only'],
    ['git branch -D old', 'create or delete'],
    ['git config user.email x', 'without --get'],
    ['git -c alias.x=!rm log', 'global option'],
    ['ls && git commit -m x', 'not read-only'],
    ['/usr/bin/git push', 'not read-only'],
    ['xargs git push', 'indirectly'],
    ['bash -c "git push"', 'indirectly'],
    ['GIT_DIR=x git commit', 'indirectly'],
    ['echo $(git commit -m x)', 'substitution'],
    ['git-lfs push origin', 'Git extension'],
    ['gh pr create --fill', 'can change'],
    ['gh pr merge 12', 'can change'],
    ['pnpm version minor', 'creates a Git commit'],
  ])('%s changes Git state (%s)', (command, reason) => {
    const result = assessGitUsage(command, 'bash');
    expect(result.mutating).toBe(true);
    expect(result.reason).toContain(reason);
  });

  it.each([
    "& 'C:\\Program Files\\Git\\cmd\\git.exe' push",
    'Start-Process git -ArgumentList push',
    'Invoke-Expression "git push"',
    'Get-ChildItem | ForEach-Object { git add $_ }',
    '(git commit -m x)',
  ])('PowerShell: %s changes Git state', (command) => {
    expect(assessGitUsage(command, 'powershell').mutating).toBe(true);
  });

  describe('read-only checks are not mistaken for Git changes', () => {
    it.each([
      // Searches and prints whose arguments merely mention Git (blocked before JRY-0059).
      ['grep -n "git" packages/policy-engine/test/shell.test.ts | head -80', 'bash'],
      ['rg "git push" src', 'bash'],
      ['grep -rn "hard.git-mutation" tests/integration', 'bash'],
      ['echo "run git status first"', 'bash'],
      ['cat a.ts && grep -n "git commit" b.ts | wc -l', 'bash'],
      ['Select-String -Path src\\shell.ts -Pattern "git push"', 'powershell'],
      ['Get-Content README.md | Select-String git', 'powershell'],
      ['gh pr view 12 | grep git', 'bash'],
      // Several lines, each read-only.
      ['git status\ngit diff --stat', 'bash'],
      ['cd sub\r\ngit log --oneline -5\r\ngit show HEAD --stat', 'bash'],
      ['git log \\\n  --oneline -5', 'bash'],
      ['git status\ngit diff --stat', 'powershell'],
      // Global options that only change how Git reads or prints.
      ['git -c core.quotepath=false diff --stat', 'bash'],
      ['git -c color.ui=never log --oneline', 'powershell'],
      ['git --version', 'bash'],
      ['git --git-dir=../other/.git log -1', 'bash'],
      ['git --work-tree ../other --git-dir ../other/.git status', 'bash'],
      ['git --literal-pathspecs ls-files', 'bash'],
      // More read-only subcommands and listing forms.
      ['git stash list', 'bash'],
      ['git stash show -p stash@{0}', 'bash'],
      ['git worktree list --porcelain', 'bash'],
      ['git tag', 'bash'],
      ['git tag -l "v1.*"', 'bash'],
      ['git tag --list --sort=-creatordate', 'bash'],
      ['git tag --contains HEAD', 'bash'],
      ['git branch -a', 'bash'],
      ['git branch -av', 'bash'],
      ['git branch --contains abc123', 'bash'],
      ['git branch --merged master', 'bash'],
      ['git branch --list "feat*"', 'bash'],
      ['git branch --sort=-committerdate --format=%(refname:short)', 'bash'],
      ['git config user.name', 'bash'],
      ['git config --global core.autocrlf', 'bash'],
      ['git config get user.email', 'bash'],
      ['git config list', 'bash'],
      ['git config --get-regexp alias', 'bash'],
      ['git for-each-ref refs/heads', 'bash'],
      ['git show-ref --heads', 'bash'],
      ['git ls-remote origin', 'bash'],
      ['git diff-tree --no-commit-id --name-only -r HEAD', 'bash'],
      ['git check-ignore -v dist/x.js', 'bash'],
      ['git count-objects -v', 'bash'],
      ['git cherry -v master', 'bash'],
      ['git reflog -10', 'bash'],
      ['git reflog show master', 'bash'],
    ] as const)('%s', (command, dialect) => {
      expect(assessGitUsage(command, dialect)).toMatchObject({ mutating: false });
    });
  });

  describe('every Git change stays refused', () => {
    it.each([
      ['git merge feature', 'not read-only'],
      ['git rebase master', 'not read-only'],
      ['git checkout master', 'not read-only'],
      ['git reset --hard', 'not read-only'],
      ['git cherry-pick abc', 'not read-only'],
      ['git revert HEAD', 'not read-only'],
      ['git clean -fd', 'not read-only'],
      ['git rm x', 'not read-only'],
      ['git mv a b', 'not read-only'],
      ['git apply x.patch', 'not read-only'],
      ['git am x.patch', 'not read-only'],
      ['git gc', 'not read-only'],
      ['git update-ref refs/heads/x HEAD', 'not read-only'],
      ['git symbolic-ref HEAD refs/heads/x', 'not read-only'],
      ['git notes add -m x', 'not read-only'],
      ['git submodule update', 'not read-only'],
      ['git stash pop', 'git stash is not read-only'],
      ['git stash drop', 'git stash is not read-only'],
      ['git stash push -m x', 'git stash is not read-only'],
      ['git stash list extra && git stash apply', 'git stash is not read-only'],
      ['git worktree add ../x', 'git worktree is not read-only'],
      ['git worktree remove ../x', 'git worktree is not read-only'],
      ['git tag -a v1 -m release', 'git tag with these arguments'],
      ['git tag -d v1', 'git tag with these arguments'],
      ['git tag -f v1', 'git tag with these arguments'],
      ['git tag -l -d v1', 'git tag with these arguments'],
      ['git tag --contains HEAD v2', 'git tag with these arguments'],
      ['git branch feature', 'create or delete'],
      ['git branch -m old new', 'create or delete'],
      ['git branch -c old new', 'create or delete'],
      ['git branch -f master HEAD~1', 'create or delete'],
      ['git branch -d old', 'create or delete'],
      ['git branch --set-upstream-to=origin/x', 'create or delete'],
      ['git branch -u origin/x', 'create or delete'],
      ['git branch --contains abc new-branch', 'create or delete'],
      ['git branch --edit-description', 'create or delete'],
      ['git config user.name x', 'without --get'],
      ['git config set user.name x', 'without --get'],
      ['git config --global user.email x@y', 'without --get'],
      ['git config --unset user.name', 'option may write'],
      ['git config --add x.y z', 'option may write'],
      ['git config --replace-all x.y z', 'option may write'],
      ['git config -e', 'option may write'],
      ['git config core', 'without --get'],
      ['git reflog expire --expire=now --all', 'git reflog expire'],
      ['git reflog delete HEAD@{1}', 'git reflog delete'],
      ['git -c core.pager=rm log', 'global option'],
      ['git -c diff.external=x diff', 'global option'],
      ['git -c core.fsmonitor=x status', 'global option'],
      ['git -c color.ui=never -c alias.st=!rm st', 'global option'],
      ['git -c core.quotepath=false commit -m x', 'not read-only'],
      ['git --exec-path=x status', 'global option'],
      ['git --git-dir=../x/.git push', 'not read-only'],
      // Multi-line: any line that changes Git refuses the whole command.
      ['git status\ngit push', 'not read-only'],
      ['git status\r\ngit commit -m x', 'not read-only'],
      ['cd sub\n  git pull', 'not read-only'],
      ['git log --oneline \\\n  && git push', 'not read-only'],
      ['git status; \\\ngit push', 'not read-only'],
      ['if true; then\n  git merge x\nfi', 'not read-only'],
      ['bash <<EOF\ngit push\nEOF', 'not read-only'],
      ['bash -c "git status\ngit push"', 'indirectly'],
      // Something in the command runs its arguments: words that mention Git count.
      ['echo git push | bash', 'indirectly'],
      ['echo "git push" | sh', 'indirectly'],
      ['rg -l x | xargs git add', 'indirectly'],
      ['grep -l x src | xargs git rm', 'indirectly'],
      ['bash -c "echo x;git push"', 'indirectly'],
      ['sh -c "true&&git commit -m x"', 'indirectly'],
      ['find . -name x -exec git add {} ;', 'indirectly'],
      ['rg --pre git x', 'indirectly'],
      ['GIT_DIR=x git status', 'indirectly'],
      ['env git push', 'indirectly'],
      ['cat <(git push)', 'process substitution'],
      ['diff <(git show HEAD:a) a', 'process substitution'],
      ['git -C "$(git rev-parse --show-toplevel)" status', 'substitution'],
    ])('%s (%s)', (command, reason) => {
      const result = assessGitUsage(command, 'bash');
      expect(result.mutating, command).toBe(true);
      expect(result.reason).toContain(reason);
    });

    it.each([
      'Get-ChildItem | Where-Object { git push }',
      'Select-String -Pattern x | ForEach-Object { git add $_.Path }',
      'Write-Output "git push" | Invoke-Expression',
      'echo "git push" | iex',
      'git status\ngit push origin master',
      'Select-String git (git push)',
      'cmd /c "git push"',
      'pwsh -Command "git commit -m x"',
    ])('PowerShell: %s', (command) => {
      expect(assessGitUsage(command, 'powershell').mutating, command).toBe(true);
    });
  });
});

const readOnlyBash = [
  'git status',
  'git status --porcelain=v2',
  'git --no-pager log --oneline -5',
  'git -C ../other diff HEAD~1',
  'git branch --show-current',
  'git remote -v',
  'git config --get user.name',
  'ls -la && pwd',
  'cat README.md | head -20',
  'grep -rn "TODO" src 2>/dev/null',
  'rg foo src | wc -l',
  'find . -name "*.ts" -type f',
  'node --version',
  'cd sub && git log',
  'echo "a > b"',
  'git --no-optional-locks status --short',
  'node dist/cli/jerry.mjs status',
  'node D:\\Projekciki\\jerry\\dist\\cli\\jerry.mjs task list',
  'jerry repo list',
  'jerry core status',
  'jerry events',
  'node dist/cli/jerry.mjs events --limit 20 --verdict warn',
  'jerry db backups',
  'jerry repo map',
  'jerry repo map . --json',
  'jerry repo map D:\\Work\\api --search Cart --depth=3',
  'jerry repo map --search Cart --json',
  'jerry repo map --through "GET /orders" --depth 4 .',
  'node dist/cli/jerry.mjs workspace map Pobudka --through "POST /carts/items" --depth 8',
  'jerry workspace map --json shop --search=Order',
  'sed -n 1,80p apps/core/src/usage-store.ts',
  "sed -n '$p' file.txt",
  "sed -n '/^export/p' a.ts b.ts",
  "sed -nE '10,+5p; 40p' file",
  "sed -n -e '1p' -e '$=' file",
  "sed -n '/foo/,/bar/!p' file",
  'sed 5p file',
  'cut -d: -f1 /etc/passwd | sort | uniq -c',
  'nl -ba file | tac',
  "tr ',' ' '",
  'uniq file.txt',
  'tree -L 2 -a src',
];

const writeCapableBash = [
  ['rm -rf src', 'not on the read-only allowlist'],
  ['echo hi > file.txt', 'output redirection'],
  ['cat a >> b', 'output redirection'],
  ['git commit -m x', 'not read-only'],
  ['git checkout -- .', 'not read-only'],
  ['git branch new-feature', 'create or delete'],
  ['git remote add evil https://x', 'modify remotes'],
  ['git config user.name x', 'without --get'],
  ['git -c core.pager=rm log', 'global option'],
  ['git diff --output=patch.txt', 'writes or runs a pager'],
  ['ls; rm -rf .', 'not on the read-only allowlist'],
  ['ls && touch x', 'not on the read-only allowlist'],
  ['ls || npm install', 'not on the read-only allowlist'],
  ['cat $(rm x)', 'command substitution'],
  ['cat `rm x`', 'command substitution'],
  ['find . -delete', 'find action'],
  ['find . -exec rm {} ;', 'find action'],
  ['sort -o out.txt in.txt', 'output file'],
  ['node -e "require(\'fs\').writeFileSync(\'x\',\'\')"', 'arbitrary code'],
  ['FOO=1 ls', 'environment assignment'],
  ['./ls', 'explicit executable path'],
  ['ls\nrm -rf .', 'multi-line'],
  ['echo "unterminated', 'unbalanced quotes'],
  ['cat <(rm x)', 'process substitution'],
  ['sed -i s/a/b/ file', 'sed option -i'],
  ['sed -ni 1p file', 'sed option -ni'],
  ['sed --in-place 1p file', 'sed option --in-place'],
  ['sed -n -f script.sed file', 'sed option -f'],
  ["sed -n '1w out.txt' file", 'not print-only'],
  ["sed -n '1W out.txt' file", 'not print-only'],
  ["sed 's/a/b/' file", 'not print-only'],
  ["sed 's/a/b/w out.txt' file", 'not print-only'],
  ["sed 's/a/id/e' file", 'not print-only'],
  ["sed '1e rm -rf .' file", 'not print-only'],
  ["sed -n -e 1p -e '1w out' file", 'not print-only'],
  ['sed -n', 'sed without a script'],
  ['sed -n 1p a > b', 'output redirection'],
  ['uniq in.txt out.txt', 'second file argument'],
  ['tree -o out.txt', 'output file'],
  ['tree -aR', 'output file'],
  ['tac a; rm b', 'not on the read-only allowlist'],
  ['node dist/cli/jerry.mjs task create --repo . --title x --scope a', 'changes JERRY state'],
  ['jerry plan revise JRY-0001 --scope a', 'changes JERRY state'],
  ['jerry repo map --purge', 'changes JERRY state'],
  ['jerry workspace map', 'changes JERRY state'],
  ['jerry workspace map --json', 'changes JERRY state'],
  ['jerry repo map flows accept FLW-1', 'changes JERRY state'],
  ['jerry repo map . extra', 'changes JERRY state'],
  ['jerry workspace map shop accept FLW-1', 'changes JERRY state'],
  ['node dist/cli/jerry.mjs workspace map shop flows delete FLW-2', 'changes JERRY state'],
  ['jerry repo map --search', 'changes JERRY state'],
  ['jerry repo map --search --purge', 'changes JERRY state'],
  ['jerry repo map --depth=3 --force', 'changes JERRY state'],
  ['jerry workspace create shop a b', 'changes JERRY state'],
  ['jerry workspace map shop; rm -rf src', 'not on the read-only allowlist'],
  ['node scripts/other.mjs status', 'arbitrary code'],
] as const;

describe('assessShellCommand (bash)', () => {
  it.each(readOnlyBash)('treats %s as read-only', (command) => {
    expect(assessShellCommand(command, 'bash')).toMatchObject({ readOnly: true });
  });

  it.each(writeCapableBash)('treats %s as write-capable (%s)', (command, reason) => {
    const result = assessShellCommand(command, 'bash');
    expect(result.readOnly).toBe(false);
    expect(result.reason).toContain(reason);
  });
});

describe('assessShellCommand (powershell)', () => {
  it.each([
    'Get-ChildItem -Recurse -Filter *.ts',
    'Get-Content README.md | Select-Object -First 20',
    'git status',
    'Test-Path .\\src',
    'Select-String -Path src\\*.ts -Pattern TODO 2>$null',
    'Get-ChildItem src | Group-Object Extension',
    'Get-Item README.md | Get-Member',
    'Get-ChildItem | Format-Wide Name',
    'Compare-Object -ReferenceObject a -DifferenceObject b',
  ])('treats %s as read-only', (command) => {
    expect(assessShellCommand(command, 'powershell')).toMatchObject({ readOnly: true });
  });

  it.each([
    ['Set-Content x.txt hi', 'not on the read-only allowlist'],
    ['Remove-Item -Recurse src', 'not on the read-only allowlist'],
    ['Get-Content a > b', 'output redirection'],
    ['Get-Content (Remove-Item x)', 'sub-expression'],
    ['Get-ChildItem | Where-Object { Remove-Item $_; $true }', 'script block'],
    ['& rm x', 'not on the read-only allowlist'],
    ['Get-Content a; Remove-Item b', 'not on the read-only allowlist'],
    ['iex "rm x"', 'not on the read-only allowlist'],
  ] as const)('treats %s as write-capable (%s)', (command, reason) => {
    const result = assessShellCommand(command, 'powershell');
    expect(result.readOnly).toBe(false);
    expect(result.reason).toContain(reason);
  });

  it('does not accept bash-only commands in PowerShell', () => {
    expect(assessShellCommand('head -5 a.txt', 'powershell').readOnly).toBe(false);
  });
});

describe('shellWriteTargets', () => {
  it.each([
    ["mkdir -p src notes && printf 'a' > src/a.txt && printf 'b' > notes/b.txt", ['src/a.txt', 'notes/b.txt']],
    ['echo x >> log.txt', ['log.txt']],
    ['echo x>out.txt', ['out.txt']],
    ['cmd 2> err.log', ['err.log']],
    ['echo "a > b" > "my file.txt"', ['my file.txt']],
    ['echo x | tee -a a.txt b.txt', ['a.txt', 'b.txt']],
    ['touch -d 2026-01-01 x.txt y.txt', ['x.txt', 'y.txt']],
    ['cat a > b; cat c > b', ['b']],
    ["printf 'a'\n> multi.txt", ['multi.txt']],
    // Not files, or not resolvable from the text: left out.
    ['npm test > /dev/null 2>&1', []],
    ['echo x >&2', []],
    ['echo x 1>&2 && echo y > y.txt', ['y.txt']],
    ['echo $X > $OUT', []],
    ['echo x > ~/out.txt', []],
    ['echo x > logs/*.txt', []],
    ['echo x > /dev/stderr', []],
    ['cp a b', []],
    ['echo "unbalanced > x', []],
  ] as const)('bash: %s writes %j', (command, expected) => {
    expect(shellWriteTargets(command, 'bash')).toEqual(expected);
  });

  it.each([
    ["Set-Content -Path notes/b.txt -Value 'b'", ['notes/b.txt']],
    ['Set-Content x.txt hi', ['x.txt']],
    ["'b' | Out-File -FilePath out.txt -Encoding utf8", ['out.txt']],
    ["Add-Content -Value 'x' -LiteralPath 'C:\\Repo\\log.txt'", ['C:\\Repo\\log.txt']],
    ['New-Item -ItemType File -Path src -Name a.ts', ['src/a.ts']],
    ['New-Item -ItemType Directory -Path notes', []],
    ['Get-Process | Tee-Object procs.txt', ['procs.txt']],
    ['Get-Content a *> all.txt', ['all.txt']],
    ['Get-Content a > $null', []],
    ['Set-Content -Path $env:TEMP/x.txt -Value 1', []],
    ['tee a.txt', ['a.txt']],
  ] as const)('PowerShell: %s writes %j', (command, expected) => {
    expect(shellWriteTargets(command, 'powershell')).toEqual(expected);
  });

  it('keeps the read-only verdicts of redirecting commands', () => {
    expect(assessShellCommand('echo x >&2', 'bash')).toMatchObject({ readOnly: false, reason: 'output redirection' });
    expect(assessShellCommand('cat a 2>&1 | head -5', 'bash').readOnly).toBe(true);
  });
});
