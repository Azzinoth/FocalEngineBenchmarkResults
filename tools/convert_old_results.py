"""Moves results of the old format to results/<application>/<commit>/<machine>/<suite>/report.json, the format is described
in Report/ReportFormat.md of the benchmark repo. Old results are in runs/ (engine) and editor/runs/ (editor).

It is needed once, but it can be run again when a job published a result of the old format after that.
"""
import json
import re
import shutil
from pathlib import Path

root = Path(__file__).resolve().parent.parent
APPLICATIONS = {'runs': 'FocalEngine', 'editor/runs': 'FocalEngineEditor'}
PROJECT_VALUES = ('load_ms', 'fps_avg', 'frame_ms_median', 'frame_ms_p95', 'memory_mb', 'memory_start_mb', 'memory_peak_mb')
LOAD_VALUES = ('gpu_load_before_pct', 'cpu_load_before_pct')
# Memory of the same editor build varied by 11% between runs, of the engine benchmark by 2.6%.
EDITOR_MEMORY_NOISE_PCT = 12


def is_build(test):
    return test['name'].startswith('Build (')


def suite_name_of(source):
    return source.split('/')[-1]


def convert_values(test):
    """Values of every pass, results of the first days have only one number for each value."""
    if test.get('passes'):
        names = [name for name in PROJECT_VALUES + LOAD_VALUES if any(name in one_pass for one_pass in test['passes'])]
        values = {name: [one_pass.get(name) for one_pass in test['passes']] for name in names}
        for name in LOAD_VALUES:
            if name in test and name not in values:
                values[name] = test[name]

        return values

    values = {}
    if test.get('ms') is not None:
        # Time of a project was its load time when it passed, time of the whole run when it did not.
        is_load_time = 'checks' not in test and test['status'] == 'passed'
        values['load_ms' if is_load_time else 'time_ms'] = test['ms']

    values.update({name: test[name] for name in PROJECT_VALUES + LOAD_VALUES if name in test})
    values.update(test.get('metrics', {}))
    return values


def find_new_references(runs_folder):
    """Results do not have the path of a reference that they created, but the next result compared with it has."""
    paths = list(root.glob(f'{runs_folder}/*/*/result.json')) + list(root.glob(f'{runs_folder}/*/*/*/result.json'))
    results = sorted((json.loads(path.read_text(encoding='utf-8-sig')) for path in paths), key=lambda result: result['started'], reverse=True)
    next_reference = {}
    for result in results:
        for shot in result.get('screenshots', []):
            if shot.get('reference'):
                next_reference[shot['scene']] = shot['reference']
            elif shot.get('reference_created'):
                shot_references[shot['file']] = next_reference.get(shot['scene'])


# Path of a screenshot to the path of the reference that it became.
shot_references = {}


def convert_image(shot, old_folder, new_folder):
    image = {'name': shot.get('image', 'Screenshot')}
    for old_key, new_key in (('file', 'file'), ('thumb', 'thumb'), ('difference', 'difference')):
        if not shot.get(old_key):
            continue

        relative_path = Path(shot[old_key]).relative_to(old_folder)
        (new_folder / relative_path).parent.mkdir(parents=True, exist_ok=True)
        shutil.move(root / shot[old_key], new_folder / relative_path)
        image[new_key] = relative_path.as_posix()

    if 'diff_pct' in shot or 'size' in shot:
        image['status'] = shot['status']

    for key in ('diff_pct', 'max_diff_pct', 'reference'):
        if key in shot:
            image[key] = shot[key]

    if 'size' in shot:
        image['message'] = f"Image is {shot['size']}, its reference is {shot['reference_size']}, they were not compared."

    if shot.get('reference_created'):
        reference = shot.get('reference') or shot_references.get(shot['file'])
        image.pop('reference', None)
        if reference:
            image['new_reference'] = reference
        else:
            image['message'] = 'This image became the reference.'

    return image


def convert_case(test, shots, old_folder, new_folder):
    case = {'name': test['name'], 'status': test['status']}
    for old_key, new_key in (('message', 'message'), ('tree', 'input_id')):
        if test.get(old_key):
            case[new_key] = test[old_key]

    values = convert_values(test)
    if values:
        case['values'] = values

    if test.get('checks'):
        case['checks'] = test['checks']

    images = [convert_image(shot, old_folder, new_folder) for shot in shots if shot.get('test', shot['scene']) == test['name']]
    if images:
        case['images'] = images

    return case


def convert_suite(old, suite, source, tests, application, machine, sha, old_folder):
    new_folder = root / 'results' / application / sha / machine / re.sub(r'[^A-Za-z0-9_-]+', '_', suite)
    if new_folder.exists():
        shutil.rmtree(new_folder)
    new_folder.mkdir(parents=True)

    related = [{'name': suite_name_of(s['repository']), 'repository': s['repository'], 'commit': s['commit']}
               for s in old.get('project_sources', []) if source is None or s['repository'] == source]
    if old.get('engine_commit'):
        related.append({'name': 'FocalEngine', 'repository': 'Azzinoth/FocalEngine', 'commit': old['engine_commit']})

    cases = [convert_case(test, old.get('screenshots', []), old_folder, new_folder) for test in tests]
    used_values = {name for case in cases for name in case.get('values', {})}
    value_info = {}
    if application == 'FocalEngineEditor' and 'memory_mb' in used_values:
        value_info['memory_mb'] = {'noise_pct': EDITOR_MEMORY_NOISE_PCT}
    # Only a project that did not load has it, a column would be empty for the others.
    if 'time_ms' in used_values and old.get('kind', 'projects') == 'projects':
        value_info['time_ms'] = {'place': 'details'}

    steps = [{key: test[key] for key in ('name', 'status', 'ms', 'message') if test.get(key) is not None} for test in old['tests'] if is_build(test)]
    report = {
        'format': 1,
        'application': {'name': application, 'repository': 'Azzinoth/' + application},
        'commit': sha,
        'machine': {'name': machine, **old['machine']},
        'suite': suite,
        'started': old['started'],
        'finished': old['finished'],
        'steps': steps,
        'related_commits': related,
        'value_info': value_info,
        'cases': cases,
        'published': {'run_url': old.get('run_url'), 'benchmark_commit': old.get('benchmark_commit'), 'commit': old['commit']},
    }
    report = {key: value for key, value in report.items() if value or key == 'cases'}
    (new_folder / 'report.json').write_text(json.dumps(report, indent=1, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')


def convert(runs_folder, application):
    find_new_references(runs_folder)
    count = 0
    # A machine folder has one result of all suites, or a folder for every suite.
    paths = sorted(root.glob(f'{runs_folder}/*/*/result.json')) + sorted(root.glob(f'{runs_folder}/*/*/*/result.json'))
    for path in paths:
        old = json.loads(path.read_text(encoding='utf-8-sig'))
        old_folder = path.parent.relative_to(root).as_posix()
        sha, machine = path.parent.relative_to(root / runs_folder).parts[:2]
        tests = [test for test in old['tests'] if not is_build(test)]
        if 'suite' in old:
            convert_suite(old, old['suite'], None, tests, application, machine, sha, old_folder)
            count += 1
        else:
            for source in [s['repository'] for s in old['project_sources']]:
                own_tests = [test for test in tests if test['source'] == source]
                convert_suite(old, suite_name_of(source), source, own_tests, application, machine, sha, old_folder)
                count += 1

        path.unlink()

    print(f'{application}: {len(paths)} results of the old format, {count} reports.')


for runs_folder, application in APPLICATIONS.items():
    convert(runs_folder, application)

for runs_folder in APPLICATIONS:
    left = [path for path in (root / runs_folder).rglob('*') if path.is_file()]
    if left:
        print(f'{runs_folder} is kept, no result uses these files: {", ".join(str(path.relative_to(root)) for path in left[:5])}')
    elif (root / runs_folder).exists():
        shutil.rmtree(root / runs_folder)

for old_index in ('index.json', 'editor/index.json'):
    (root / old_index).unlink(missing_ok=True)

if (root / 'editor').exists() and not any((root / 'editor').iterdir()):
    (root / 'editor').rmdir()
