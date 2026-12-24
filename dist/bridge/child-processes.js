import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
export function listChildPids(ppid) {
    const children = [];
    let entries;
    try {
        entries = readdirSync("/proc");
    }
    catch {
        return children;
    }
    for (const entry of entries) {
        if (!/^\d+$/.test(entry))
            continue;
        try {
            const stat = readFileSync(join("/proc", entry, "stat"), "utf8");
            const afterComm = stat.slice(stat.indexOf(")") + 2).split(" ");
            if (Number(afterComm[1]) === ppid)
                children.push(Number(entry));
        }
        catch {
            // the process vanished mid-scan
        }
    }
    return children;
}
