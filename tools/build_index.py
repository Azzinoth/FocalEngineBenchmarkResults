"""Rebuilds the index files that the results page reads, from every results/<application>/<commit>/<machine>/<suite>/report.json.

results/index.json is the list of applications, an application is on the page when it has a report.
results/<application>/index.json has all reports of the application, its machines, and commits that have results.
Nothing here depends on an application, a suite or a value, what a report can have is described in Report/ReportFormat.md of the benchmark repo.
"""
import datetime
import json
from pathlib import Path

root = Path(__file__).resolve().parent.parent
results_folder = root / 'results'
generated_at = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def write_json(path, data):
    path.write_text(json.dumps(data, indent=1, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')


def build_application(folder):
    reports = []
    # Paths are compared without case on Windows, parts of a path give the same order everywhere.
    for path in sorted(folder.glob('*/*/*/report.json'), key=lambda path: path.parts):
        report = json.loads(path.read_text(encoding='utf-8-sig'))
        # Images and files of a report are next to it.
        report['folder'] = path.parent.relative_to(root).as_posix() + '/'
        reports.append(report)

    if not reports:
        return None

    # Name, repo and branch of the application, and info of a machine, are taken from the newest report that has them, so updates show up.
    application = {}
    machines = {}
    commits = {}
    for report in sorted(reports, key=lambda report: report['started']):
        application.update(report['application'])
        machines[report['machine']['name']] = report['machine']
        commit = report.get('published', {}).get('commit')
        if commit:
            commits[report['commit']] = commit

    write_json(folder / 'index.json', {
        'generated_at': generated_at,
        'application': application,
        'machines': [machines[name] for name in sorted(machines)],
        'commits': commits,
        'reports': reports,
    })
    print(f'{application["name"]}: {len(machines)} machines, {len({report["commit"] for report in reports})} commits, {len(reports)} reports.')
    return {**application, 'folder': folder.name}


applications = [build_application(folder) for folder in sorted(results_folder.iterdir()) if folder.is_dir()]
applications = sorted((application for application in applications if application), key=lambda application: application['name'].lower())
write_json(results_folder / 'index.json', {'generated_at': generated_at, 'applications': applications})
