/**
 * Run `check` until it reports no problems, waiting between attempts. Returns
 * the last attempt's problems, empty once a check passes.
 */
export async function pollProblems(
    check: () => string[],
    attempts: number,
    wait: () => Promise<unknown>,
): Promise<string[]> {
    let problems = check();
    for (let attempt = 1; problems.length > 0 && attempt < attempts; attempt++) {
        await wait();
        problems = check();
    }
    return problems;
}
