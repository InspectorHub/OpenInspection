/**
 * Global-table exceptions to the tenant-owned schema rule.
 *
 * Every tenant-owned table carries `tenant_id`. The tables below do not,
 * because no single tenant owns their rows: deployment-wide catalogues,
 * dedup ledgers keyed by an external event, the tenants table itself, and
 * identity/session records that exist before a tenant is resolved. A new
 * table without `tenant_id` fails the schema-conventions gate until it is
 * added here with its reason — the exception is a decision, not a default.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

export const GLOBAL_TABLES = {
    sms_disclosure_versions: 'deployment-wide disclosure text versions, identical for every tenant',
    deployment_legal_versions: 'deployment-wide legal text versions, identical for every tenant',
    agent_terms_acceptances: 'acceptance is by an agent identity, recorded before tenant resolution',
    marketplace_libraries: 'shared catalogue of installable libraries, not tenant data',
    processed_webhook_events: 'webhook dedup ledger keyed by the provider event id',
    recalls: 'shared recall catalogue imported from the regulator feed',
    recall_models: 'shared recall catalogue (models), not tenant data',
    recall_manufacturers: 'shared recall catalogue (manufacturers), not tenant data',
    recall_sync_state: 'singleton sync state for the shared recall catalogue',
    statutory_form_sightings: 'shared statutory-form catalogue observations',
    statutory_form_versions: 'shared statutory-form catalogue versions',
    tenants: 'the tenant registry itself; its id is the tenant identifier',
    discovery_objections: 'objections recorded against a discovery listing before a tenant owns it',
    sync_outbox: 'deployment-level outbox; rows carry their tenant in the payload envelope',
    slug_reservations: 'global slug namespace reservation, must be unique across tenants',
    processed_cmd_events: 'command dedup ledger keyed by the command event id',
    parked_cmd_events: 'parked command ledger keyed by the command event id',
    session_invalidations: 'identity-level session invalidation, resolved before tenant context',
    verify_export_attempts: 'rate-limit ledger for public verification exports, keyed by envelope',
};

/**
 * Parse sqliteTable declarations from the TypeScript AST and report which
 * carry a tenant_id column. Text scanning cannot tell a declaration from
 * one quoted in a comment or string, and brace counting ends the table
 * body at the first '}' inside a string or regex default; the AST has
 * neither problem, and formatting (whitespace before the parenthesis)
 * cannot hide a table either.
 */
export function scanTables(root, files) {
    const tables = [];
    for (const file of files) {
        const source = ts.createSourceFile(
            file, readFileSync(join(root, file), 'utf8'), ts.ScriptTarget.Latest, true,
        );
        // Bindings that name Drizzle's sqliteTable: a named import (possibly
        // aliased) or a namespace import called as ns.sqliteTable. The bare
        // identifier stays recognised for files whose import the scan
        // cannot see, so import style cannot bypass the check.
        const tableNames = new Set(['sqliteTable']);
        const namespaces = new Set();
        for (const stmt of source.statements) {
            if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteralLike(stmt.moduleSpecifier)
                || !stmt.moduleSpecifier.text.startsWith('drizzle-orm')) continue;
            const bindings = stmt.importClause?.namedBindings;
            if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
            if (bindings && ts.isNamedImports(bindings)) {
                for (const el of bindings.elements) {
                    if ((el.propertyName ?? el.name).text === 'sqliteTable') tableNames.add(el.name.text);
                }
            }
        }
        const isTableCall = (node) => ts.isCallExpression(node) && (
            (ts.isIdentifier(node.expression) && tableNames.has(node.expression.text))
            || (ts.isPropertyAccessExpression(node.expression)
                && node.expression.name.text === 'sqliteTable'
                && ts.isIdentifier(node.expression.expression)
                && namespaces.has(node.expression.expression.text)));
        // Column objects referenced by name (const columns = {...};
        // sqliteTable('t', columns), or spread into the literal) resolve
        // to their declaration in the same file.
        const declarations = new Map();
        const collectDecls = (node) => {
            if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
                declarations.set(node.name.text, node.initializer);
            }
            ts.forEachChild(node, collectDecls);
        };
        collectDecls(source);
        const visit = (node) => {
            if (isTableCall(node)
                && node.arguments.length >= 2
                && ts.isStringLiteralLike(node.arguments[0])) {
                let tenantOwned = false;
                const seen = new Set();
                const scanBody = (inner) => {
                    if (ts.isIdentifier(inner) && declarations.has(inner.text) && !seen.has(inner.text)) {
                        seen.add(inner.text);
                        scanBody(declarations.get(inner.text));
                        return;
                    }
                    if (ts.isPropertyAssignment(inner)
                        && inner.name.getText(source) === 'tenantId') tenantOwned = true;
                    if (ts.isCallExpression(inner)
                        && inner.arguments.some((a) => ts.isStringLiteralLike(a) && a.text === 'tenant_id')) {
                        tenantOwned = true;
                    }
                    ts.forEachChild(inner, scanBody);
                };
                scanBody(node.arguments[1]);
                tables.push({ name: node.arguments[0].text, file, tenantOwned });
            }
            ts.forEachChild(node, visit);
        };
        visit(source);
    }
    return tables;
}

export function runGlobalTables(root, files) {
    const tables = scanTables(root, files);
    if (tables.length === 0) {
        console.error('global-tables: scanned 0 tables — an empty scan is a failure, not a pass.');
        process.exit(1);
    }
    const problems = [];
    for (const [name, reason] of Object.entries(GLOBAL_TABLES)) {
        if (typeof reason !== 'string' || reason.trim().length < 10) problems.push(`${name}: global-table exception has no reason — state why no tenant owns it`);
    }
    for (const table of tables) {
        if (!table.tenantOwned && !Object.hasOwn(GLOBAL_TABLES, table.name)) {
            problems.push(`${table.name} (${table.file}) has no tenant_id and is not an enumerated global table — add tenant_id, or add it to scripts/lib/global-tables.mjs with the reason no tenant owns it`);
        }
        if (table.tenantOwned && Object.hasOwn(GLOBAL_TABLES, table.name)) {
            problems.push(`${table.name} now carries tenant_id but is still listed as global — remove the stale exception`);
        }
    }
    const seen = new Set(tables.map((t) => t.name));
    for (const name of Object.keys(GLOBAL_TABLES)) {
        if (!seen.has(name)) problems.push(`${name} is listed as a global table but no such table exists — remove the stale exception`);
    }
    console.log(`global-tables: examined ${tables.length} table(s) · ${tables.filter((t) => t.tenantOwned).length} tenant-owned · ${Object.keys(GLOBAL_TABLES).length} enumerated global exception(s) · ${problems.length} problem(s)`);
    if (problems.length) {
        for (const p of problems) console.error(`  ✘ ${p}`);
        process.exit(1);
    }
}
