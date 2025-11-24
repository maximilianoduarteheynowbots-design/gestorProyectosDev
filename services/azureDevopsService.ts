
import { type WiqlResponse, type WorkItemBatchResponse, type WorkItem, type CommentsResponse, type Comment, type Profile } from '../types';

interface WiqlLinkResponse {
    workItemRelations: {
        rel: string;
        source: { id: number; };
        target: { id: number; };
    }[];
}

// --- NEW: Hierarchy Fetching ---
export interface HierarchyLink {
    sourceId: number;
    targetId: number;
    rel: string;
}

const fetchAzureApi = async <T,>(url: string, pat: string, options: RequestInit = {}): Promise<T> => {
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Basic ${btoa(`:${pat}`)}`);
    
    // Ensure Content-Type is set for POST/PATCH if not explicitly provided
    if ((options.method === 'POST' || options.method === 'PATCH') && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
    }

    let response: Response;
    try {
        response = await fetch(url, { ...options, headers });
    } catch (error) {
        if (error instanceof TypeError && error.message === 'Failed to fetch') {
            throw new Error(
                'La solicitud de red falló (Error: Failed to fetch). Esto suele ocurrir por: 1) La URL de la Organización es incorrecta (verifica que no hayas pegado "https://" en el campo de nombre). 2) Problemas de CORS si ejecutas localmente sin un proxy. 3) Bloqueadores de anuncios.'
            );
        }
        // Re-throw unexpected errors
        throw error;
    }

    // Lee la respuesta como texto primero, ya que podría ser JSON o HTML.
    const responseText = await response.text();

    // Verificar si la respuesta es HTML (Login page) independientemente del status code
    // Azure a veces devuelve 200 OK con la página de login si el PAT es inválido o la URL requiere autenticación interactiva
    const lowerResponse = responseText.trim().toLowerCase();
    if (lowerResponse.startsWith('<!doctype') || lowerResponse.startsWith('<html')) {
         throw new Error(
            'Conexión rechazada: Azure DevOps devolvió una página de inicio de sesión (HTML) en lugar de datos. ' +
            'Esto ocurre comúnmente si: 1) El nombre del Proyecto contiene espacios y no se codificó bien (ya corregido), ' +
            '2) El PAT ha expirado o es inválido, o 3) La URL de la organización está mal escrita.'
         );
    }

    if (!response.ok) {
        let errorMessage = `Error de API: ${response.status} ${response.statusText}`;
        if (response.status === 401) {
            errorMessage = 'Falló la autenticación (Error 401). Por favor, verifica tu Token de Acceso Personal (PAT). Puede que sea inválido o haya expirado.';
        } else if (responseText) {
             try {
                const errorData = JSON.parse(responseText);
                errorMessage = errorData.message || `Error de API: ${response.status} - ${errorData.typeName || 'Error desconocido'}`;
             } catch (e) {
                errorMessage = `Error de API: ${response.status} ${response.statusText}.`;
             }
        }
        throw new Error(errorMessage);
    }
    
    if (!responseText) {
        return null as T;
    }
    
    try {
        return JSON.parse(responseText);
    } catch (e) {
        console.error("Failed to parse JSON response:", e);
        throw new Error(`La respuesta del servidor no es un JSON válido. (Status: ${response.status})`);
    }
};


export const getInitialWorkItems = async (pat: string, orgUrl: string, projectName: string): Promise<WorkItem[]> => {
    const wiqlUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/wiql?api-version=7.1-preview.2`;
    
    // MODIFIED: Fetch 'Product Backlog Item' assigned to the user (@me)
    const query = {
        query: "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] = 'Product Backlog Item' AND [System.AssignedTo] = @me AND [System.State] <> 'Removed' ORDER BY [System.ChangedDate] DESC"
    };

    const wiqlResult = await fetchAzureApi<WiqlResponse>(wiqlUrl, pat, {
        method: 'POST',
        body: JSON.stringify(query)
    });

    if (!wiqlResult || !wiqlResult.workItems || wiqlResult.workItems.length === 0) {
        return [];
    }

    const ids = wiqlResult.workItems.map(item => item.id);
    return getWorkItemDetails(pat, orgUrl, ids);
};

export const getAnalyzableWorkItemsForProject = async (pat: string, orgUrl: string, projectName: string): Promise<WorkItem[]> => {
    const wiqlUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/wiql?api-version=7.1-preview.2`;
    const query = {
        query: "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] IN ('Task', 'Linea') ORDER BY [System.Id] DESC"
    };

    const wiqlResult = await fetchAzureApi<WiqlResponse>(wiqlUrl, pat, {
        method: 'POST',
        body: JSON.stringify(query)
    });

    if (!wiqlResult || !wiqlResult.workItems || wiqlResult.workItems.length === 0) {
        return [];
    }

    const ids = wiqlResult.workItems.map(item => item.id);
    return getWorkItemDetails(pat, orgUrl, ids);
};

export const getWorkItemDetails = async (pat: string, orgUrl: string, ids: number[], fields?: string[]): Promise<WorkItem[]> => {
    if (ids.length === 0) return [];

    const BATCH_SIZE = 200; // Límite de la API de Azure DevOps
    const idChunks: number[][] = [];
    const uniqueIds = [...new Set(ids)];

    for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
        idChunks.push(uniqueIds.slice(i, i + BATCH_SIZE));
    }

    const fetchPromises = idChunks.map(async (chunk) => {
        const idsString = chunk.join(',');
        let detailsUrl: string;

        if (fields) {
            // Always ensure System.AreaPath is included if specific fields are requested but missing AreaPath
            if (!fields.includes('System.AreaPath')) {
                fields.push('System.AreaPath');
            }
            detailsUrl = `${orgUrl}/_apis/wit/workitems?ids=${idsString}&fields=${fields.join(',')}&api-version=7.1-preview.3`;
        } else {
            detailsUrl = `${orgUrl}/_apis/wit/workitems?ids=${idsString}&$expand=relations&api-version=7.1-preview.3`;
        }

        const detailsResult = await fetchAzureApi<WorkItemBatchResponse>(detailsUrl, pat, {
            method: 'GET'
        });

        return detailsResult?.value || [];
    });

    const resultsArrays = await Promise.all(fetchPromises);
    return resultsArrays.flat();
};

export const getDirectChildWorkItems = async (pat: string, orgUrl: string, projectName: string, parentIds: number[]): Promise<WorkItem[]> => {
    if (parentIds.length === 0) {
        return [];
    }

    const wiqlUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/wiql?api-version=7.1-preview.2`;
    const query = {
        query: `
            SELECT [System.Id]
            FROM WorkItemLinks
            WHERE
                Source.[System.Id] IN (${parentIds.join(',')})
                AND [System.Links.LinkType] = 'System.LinkTypes.Hierarchy-Forward'
            MODE (MustContain)
        `
    };

    const linkResult = await fetchAzureApi<WiqlLinkResponse>(wiqlUrl, pat, {
        method: 'POST',
        body: JSON.stringify(query)
    });

    if (!linkResult || !linkResult.workItemRelations || linkResult.workItemRelations.length === 0) {
        return [];
    }

    const childIds = [...new Set(linkResult.workItemRelations.map(rel => rel.target.id))];
    
    // Fetch full details
    return getWorkItemDetails(pat, orgUrl, childIds);
};

// --- NEW FUNCTION: Get Full Hierarchy Tree ---
export const getWorkItemHierarchy = async (pat: string, orgUrl: string, projectName: string, rootId: number): Promise<{ items: WorkItem[], links: HierarchyLink[] }> => {
    const wiqlUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/wiql?api-version=7.1-preview.2`;
    
    // Consulta recursiva para obtener todo el árbol descendiente
    const query = {
        query: `
            SELECT [System.Id]
            FROM WorkItemLinks
            WHERE
                (Source.[System.Id] = ${rootId})
                AND ([System.Links.LinkType] = 'System.LinkTypes.Hierarchy-Forward')
            MODE (Recursive)
        `
    };

    const linkResult = await fetchAzureApi<WiqlLinkResponse>(wiqlUrl, pat, {
        method: 'POST',
        body: JSON.stringify(query)
    });

    if (!linkResult || !linkResult.workItemRelations || linkResult.workItemRelations.length === 0) {
        // Si no hay hijos, al menos devolvemos el item raíz
        const rootItem = await getWorkItemDetails(pat, orgUrl, [rootId]);
        return { items: rootItem, links: [] };
    }

    // Extraer todos los IDs únicos involucrados (Source y Target)
    const allIds = new Set<number>();
    const links: HierarchyLink[] = [];

    linkResult.workItemRelations.forEach(rel => {
        if (rel.target && rel.target.id) {
            allIds.add(rel.target.id);
            if (rel.source && rel.source.id) {
                allIds.add(rel.source.id);
                links.push({
                    sourceId: rel.source.id,
                    targetId: rel.target.id,
                    rel: rel.rel
                });
            }
        } else if (rel.target && rel.target.id) {
            // Caso raíz (a veces la API devuelve null en source para la raíz en la primera fila)
            allIds.add(rel.target.id);
        }
    });

    // Asegurarse que el rootId esté incluido aunque no tenga hijos (caso borde)
    allIds.add(rootId);

    const idsArray = Array.from(allIds);
    const items = await getWorkItemDetails(pat, orgUrl, idsArray);

    return { items, links };
};


export const getDescendantHourSummary = async (
    pat: string, 
    orgUrl: string,
    projectName: string,
    rootItemIds: number[],
    dateRange?: { startDate?: string; endDate?: string }
): Promise<{ estimated: number; invested: number }> => {
    if (rootItemIds.length === 0) {
        return { estimated: 0, invested: 0 };
    }

    const wiqlUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/wiql?api-version=7.1-preview.2`;
    // Recursive query will handle Feature -> PBI -> Task depth automatically
    const query = {
        query: `
            SELECT [System.Id]
            FROM WorkItemLinks
            WHERE
                Source.[System.Id] IN (${rootItemIds.join(',')})
                AND [System.Links.LinkType] = 'System.LinkTypes.Hierarchy-Forward'
                AND Target.[System.WorkItemType] IN ('Task', 'Linea')
            MODE (Recursive)
        `
    };

    const linkResult = await fetchAzureApi<WiqlLinkResponse>(wiqlUrl, pat, {
        method: 'POST',
        body: JSON.stringify(query)
    });

    if (!linkResult || !linkResult.workItemRelations || linkResult.workItemRelations.length === 0) {
        return { estimated: 0, invested: 0 };
    }

    const descendantIds = [...new Set(linkResult.workItemRelations.map(rel => rel.target.id))];

    const useDateFilter = dateRange && (dateRange.startDate || dateRange.endDate);

    if (!useDateFilter) {
        const hourDetails = await getWorkItemDetails(pat, orgUrl, descendantIds, [
            'System.WorkItemType',
            'Custom.Horasestimadasdetarea',
            'Custom.Horas'
        ]);

        let estimated = 0;
        let invested = 0;
        for (const item of hourDetails) {
            if (item.fields['System.WorkItemType'] === 'Task' && typeof item.fields['Custom.Horasestimadasdetarea'] === 'number') {
                estimated += item.fields['Custom.Horasestimadasdetarea'];
            }
            if (item.fields['System.WorkItemType'].toLowerCase() === 'linea' && typeof item.fields['Custom.Horas'] === 'number') {
                invested += item.fields['Custom.Horas'];
            }
        }
        return { estimated: Math.round(estimated), invested: Math.round(invested) };
    }

    // New logic with date filtering
    const allDetails = await getWorkItemDetails(pat, orgUrl, descendantIds, [
        'System.WorkItemType',
        'System.CreatedDate',
        'System.Parent',
        'Custom.Horasestimadasdetarea',
        'Custom.Horas',
        'Custom.Fechalinea'
    ]);

    let invested = 0;
    const relevantTaskIds = new Set<number>();

    const startDate = dateRange.startDate ? new Date(dateRange.startDate) : null;
    if (startDate) startDate.setHours(0, 0, 0, 0);

    const endDate = dateRange.endDate ? new Date(dateRange.endDate) : null;
    if (endDate) endDate.setHours(23, 59, 59, 999);

    // 1. Calculate invested hours and find related parent tasks
    for (const item of allDetails) {
        if (item.fields['System.WorkItemType'].toLowerCase() === 'linea') {
            const lineaDateStr = item.fields['Custom.Fechalinea'];
            if (lineaDateStr && typeof item.fields['Custom.Horas'] === 'number') {
                const lineaDate = new Date(lineaDateStr);
                const inRange = (!startDate || lineaDate >= startDate) && (!endDate || lineaDate <= endDate);
                if (inRange) {
                    invested += item.fields['Custom.Horas'];
                    if (item.fields['System.Parent']) {
                        relevantTaskIds.add(item.fields['System.Parent']);
                    }
                }
            }
        }
    }

    // 2. Find tasks that were created in the date range
    for (const item of allDetails) {
        if (item.fields['System.WorkItemType'] === 'Task') {
            const createdDate = new Date(item.fields['System.CreatedDate']);
            const inRange = (!startDate || createdDate >= startDate) && (!endDate || createdDate <= endDate);
            if (inRange) {
                relevantTaskIds.add(item.id);
            }
        }
    }
    
    // 3. Sum estimated hours from all relevant tasks
    let estimated = 0;
    for (const item of allDetails) {
        if (item.fields['System.WorkItemType'] === 'Task' && relevantTaskIds.has(item.id)) {
            if (typeof item.fields['Custom.Horasestimadasdetarea'] === 'number') {
                estimated += item.fields['Custom.Horasestimadasdetarea'];
            }
        }
    }
    
    return { estimated: Math.round(estimated), invested: Math.round(invested) };
};

export const getDescendantLineas = async (pat: string, orgUrl: string, projectName: string, rootItemId: number): Promise<WorkItem[]> => {
    const wiqlUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/wiql?api-version=7.1-preview.2`;
    // Uses MustContain to get only DIRECT children of type 'Linea'
    const query = {
        query: `
            SELECT [System.Id]
            FROM WorkItemLinks
            WHERE
                (Source.[System.Id] = ${rootItemId})
                AND ([System.Links.LinkType] = 'System.LinkTypes.Hierarchy-Forward')
                AND (Target.[System.WorkItemType] = 'Linea')
            MODE (MustContain)
        `
    };

    const linkResult = await fetchAzureApi<WiqlLinkResponse>(wiqlUrl, pat, {
        method: 'POST',
        body: JSON.stringify(query)
    });

    if (!linkResult || !linkResult.workItemRelations || linkResult.workItemRelations.length === 0) {
        return [];
    }

    // Filter out the root item ID (Source) to ensure we only get targets (Children)
    const descendantIds = [...new Set(linkResult.workItemRelations
        .map(rel => rel.target.id)
        .filter(id => id !== rootItemId)
    )];

    if (descendantIds.length === 0) {
        return [];
    }

    return getWorkItemDetails(pat, orgUrl, descendantIds, [
        'System.Title',
        'System.AssignedTo',
        'Custom.Horas',
        'Custom.Fechalinea'
    ]);
};

export const getSingleTaskDescendantHourSummary = async (pat: string, orgUrl: string, projectName: string, rootTaskId: number): Promise<{ estimated: number; invested: number }> => {
    const wiqlUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/wiql?api-version=7.1-preview.2`;
    const query = {
        query: `
            SELECT [System.Id]
            FROM WorkItemLinks
            WHERE
                Source.[System.Id] = ${rootTaskId}
                AND [System.Links.LinkType] = 'System.LinkTypes.Hierarchy-Forward'
                AND Target.[System.WorkItemType] IN ('Task', 'Linea')
            MODE (Recursive)
        `
    };

    const linkResult = await fetchAzureApi<WiqlLinkResponse>(wiqlUrl, pat, {
        method: 'POST',
        body: JSON.stringify(query)
    });

    if (!linkResult || !linkResult.workItemRelations || linkResult.workItemRelations.length === 0) {
        return { estimated: 0, invested: 0 };
    }

    const descendantIds = [...new Set(linkResult.workItemRelations.map(rel => rel.target.id))];

    if (descendantIds.length === 0) {
        return { estimated: 0, invested: 0 };
    }

    const hourDetails = await getWorkItemDetails(pat, orgUrl, descendantIds, [
        'System.WorkItemType',
        'Custom.Horasestimadasdetarea',
        'Custom.Horas'
    ]);

    let estimated = 0;
    let invested = 0;
    for (const item of hourDetails) {
        if (item.fields['System.WorkItemType'] === 'Task' && typeof item.fields['Custom.Horasestimadasdetarea'] === 'number') {
            estimated += item.fields['Custom.Horasestimadasdetarea'];
        }
        if (item.fields['System.WorkItemType'].toLowerCase() === 'linea' && typeof item.fields['Custom.Horas'] === 'number') {
            invested += item.fields['Custom.Horas'];
        }
    }
    
    return { estimated: Math.round(estimated), invested: Math.round(invested) };
};

// --- NEW: Efficiently Batch Fetch Hours for Multiple Tasks ---
export const getBatchTaskSummaries = async (pat: string, orgUrl: string, projectName: string, taskIds: number[]): Promise<Map<number, number>> => {
    if (taskIds.length === 0) return new Map();

    const wiqlUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/wiql?api-version=7.1-preview.2`;
    
    // Fetch all 'Linea' items that are children of the given tasks.
    // We use 'Source.Id IN (taskIds)' to efficiently query all parents at once.
    const query = {
        query: `
            SELECT [System.Id]
            FROM WorkItemLinks
            WHERE
                Source.[System.Id] IN (${taskIds.join(',')})
                AND [System.Links.LinkType] = 'System.LinkTypes.Hierarchy-Forward'
                AND Target.[System.WorkItemType] = 'Linea'
            MODE (MustContain)
        `
    };

    const linkResult = await fetchAzureApi<WiqlLinkResponse>(wiqlUrl, pat, {
        method: 'POST',
        body: JSON.stringify(query)
    });

    const resultMap = new Map<number, number>();

    if (!linkResult || !linkResult.workItemRelations || linkResult.workItemRelations.length === 0) {
        return resultMap;
    }

    // Identify which Linea belongs to which Task
    const taskLineasMap = new Map<number, number[]>(); // TaskID -> [LineaID, LineaID]
    const allLineaIds = new Set<number>();

    linkResult.workItemRelations.forEach(rel => {
        if (rel.source?.id && rel.target?.id && rel.source.id !== rel.target.id) {
            const taskId = rel.source.id;
            const lineaId = rel.target.id;
            
            if (!taskLineasMap.has(taskId)) {
                taskLineasMap.set(taskId, []);
            }
            taskLineasMap.get(taskId)!.push(lineaId);
            allLineaIds.add(lineaId);
        }
    });

    if (allLineaIds.size === 0) return resultMap;

    // Fetch details for all found Lineas (just the hours)
    const lineaDetails = await getWorkItemDetails(pat, orgUrl, Array.from(allLineaIds), ['Custom.Horas']);
    const lineaHoursMap = new Map<number, number>();
    
    lineaDetails.forEach(l => {
        const hours = (l.fields['Custom.Horas'] as number) || 0;
        lineaHoursMap.set(l.id, hours);
    });

    // Sum up per Task
    taskLineasMap.forEach((lineaIds, taskId) => {
        let total = 0;
        lineaIds.forEach(lId => {
            total += lineaHoursMap.get(lId) || 0;
        });
        resultMap.set(taskId, total);
    });

    return resultMap;
};


export const getWorkItemComments = async (pat: string, orgUrl: string, projectName: string, workItemId: number): Promise<Comment[]> => {
    const commentsUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/workitems/${workItemId}/comments?$expand=renderedText&api-version=7.1-preview.3`;
    const result = await fetchAzureApi<CommentsResponse>(commentsUrl, pat);
    return result?.comments || [];
};

export const addWorkItemComment = async (pat: string, orgUrl: string, projectName: string, workItemId: number, text: string): Promise<Comment> => {
    const commentsUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/workitems/${workItemId}/comments?api-version=7.1-preview.3`;
    const body = {
        text: text
    };
    return fetchAzureApi<Comment>(commentsUrl, pat, {
        method: 'POST',
        body: JSON.stringify(body)
    });
};

export const updateWorkItemField = async (pat: string, orgUrl: string, projectName: string, workItemId: number, fieldPath: string, value: any): Promise<WorkItem> => {
    const url = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/workitems/${workItemId}?api-version=7.1-preview.3`;
    const body = [
        {
            "op": "add",
            "path": fieldPath,
            "value": value
        }
    ];
    return fetchAzureApi<WorkItem>(url, pat, {
        method: 'PATCH',
        headers: {
            'Content-Type': 'application/json-patch+json'
        },
        body: JSON.stringify(body)
    });
};


export const getUserProfile = async (pat: string, orgName: string): Promise<{ displayName: string; avatar: string; }> => {
    const profileUrl = `https://vssps.dev.azure.com/${orgName}/_apis/profile/profiles/me?api-version=7.1-preview.1`;
    const profileData = await fetchAzureApi<Profile>(profileUrl, pat);

    const displayName = profileData?.coreAttributes?.DisplayName?.value || 'Usuario';
    const avatarBase64 = profileData?.coreAttributes?.Avatar?.value?.value || '';
    
    return {
        displayName,
        avatar: avatarBase64 ? `data:image/png;base64,${avatarBase64}` : ''
    };
};

// --- NEW: Timesheet / User Work Logs ---
export interface UserWorkLog {
    linea: WorkItem;
    parent: WorkItem | null; // Task
    project: WorkItem | null; // PBI
    root: WorkItem | null; // Feature / Epic (Highest Level)
}

export const getUserWorkLogs = async (
    pat: string, 
    orgUrl: string, 
    projectName: string, 
    startDate: string, // YYYY-MM-DD
    endDate: string    // YYYY-MM-DD
): Promise<UserWorkLog[]> => {
    const wiqlUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/wiql?api-version=7.1-preview.2`;
    
    // 1. Get all Lineas assigned to me within date range
    const query = {
        query: `
            SELECT [System.Id], [System.Title], [Custom.Fechalinea], [Custom.Horas], [System.Parent]
            FROM WorkItems
            WHERE [System.WorkItemType] = 'Linea'
            AND [System.AssignedTo] = @me
            AND [Custom.Fechalinea] >= '${startDate}'
            AND [Custom.Fechalinea] <= '${endDate}'
            ORDER BY [Custom.Fechalinea] DESC
        `
    };

    const wiqlResult = await fetchAzureApi<WiqlResponse>(wiqlUrl, pat, {
        method: 'POST',
        body: JSON.stringify(query)
    });

    if (!wiqlResult || !wiqlResult.workItems || wiqlResult.workItems.length === 0) {
        return [];
    }

    const lineaIds = wiqlResult.workItems.map(item => item.id);
    
    // 2. Fetch full details for Lineas
    const lineas = await getWorkItemDetails(pat, orgUrl, lineaIds, [
        'System.Title',
        'Custom.Fechalinea',
        'Custom.Horas',
        'System.Parent',
        'System.WorkItemType'
    ]);

    // 3. Identify Parent IDs (Direct Parents)
    const parentIds = new Set<number>();
    lineas.forEach(l => {
        if (l.fields['System.Parent']) {
            parentIds.add(l.fields['System.Parent']);
        }
    });

    // 4. Fetch Parent Details (Tasks/Bugs)
    let parentMap = new Map<number, WorkItem>();
    const grandParentIds = new Set<number>();

    if (parentIds.size > 0) {
        const parents = await getWorkItemDetails(pat, orgUrl, Array.from(parentIds), [
            'System.Title',
            'System.WorkItemType',
            'System.State',
            'System.Parent' // Need parent to find grandparent
        ]);
        
        parents.forEach(p => {
            parentMap.set(p.id, p);
            // If parent has a parent, collect it (Potential PBI)
            if (p.fields['System.Parent']) {
                grandParentIds.add(p.fields['System.Parent']);
            }
        });
    }

    // 5. Fetch Grandparents (PBIs)
    let grandParentMap = new Map<number, WorkItem>();
    const greatGrandParentIds = new Set<number>(); // For Level 4 (Feature/Epic)

    if (grandParentIds.size > 0) {
        const grandParents = await getWorkItemDetails(pat, orgUrl, Array.from(grandParentIds), [
            'System.Title',
            'System.WorkItemType',
            'System.Parent' // Need parent to find Feature/Epic
        ]);
        grandParents.forEach(gp => {
            grandParentMap.set(gp.id, gp);
            if (gp.fields['System.Parent']) {
                greatGrandParentIds.add(gp.fields['System.Parent']);
            }
        });
    }

    // 6. Fetch GreatGrandparents (Features/Epics)
    let greatGrandParentMap = new Map<number, WorkItem>();
    if (greatGrandParentIds.size > 0) {
         const greatGrandParents = await getWorkItemDetails(pat, orgUrl, Array.from(greatGrandParentIds), [
            'System.Title',
            'System.WorkItemType'
        ]);
        greatGrandParents.forEach(ggp => greatGrandParentMap.set(ggp.id, ggp));
    }

    // 7. Combine Linea + Parent + Project (PBI) + Root (Feature)
    return lineas.map(linea => {
        const parent = linea.fields['System.Parent'] ? parentMap.get(linea.fields['System.Parent']) || null : null;
        let project: WorkItem | null = null;
        let root: WorkItem | null = null;

        if (parent) {
            const grandParentId = parent.fields['System.Parent'];
            
            // Case 1: Standard Hierarchy (Feature -> PBI -> Task -> Linea)
            if (grandParentId && grandParentMap.has(grandParentId)) {
                project = grandParentMap.get(grandParentId)!;
                
                // Find Root (Feature)
                const greatGrandParentId = project.fields['System.Parent'];
                if (greatGrandParentId && greatGrandParentMap.has(greatGrandParentId)) {
                    root = greatGrandParentMap.get(greatGrandParentId)!;
                }
            } 
            // Case 2: Shallow Hierarchy (PBI -> Linea) or (Feature -> Linea)
            else if (parent.fields['System.WorkItemType'] === 'Product Backlog Item' || parent.fields['System.WorkItemType'] === 'Feature') {
                project = parent;
                // Try to find root if available
                if (project.fields['System.Parent'] && grandParentMap.has(project.fields['System.Parent'])) {
                     root = grandParentMap.get(project.fields['System.Parent'])!;
                }
            }
        }

        return {
            linea,
            parent,
            project,
            root
        };
    });
};


// --- NEW FUNCTION: Create Linea (Log Work) ---
export const createLineaWorkItem = async (
    pat: string,
    orgUrl: string, // CHANGED: Now accepts full orgUrl to prevent double-prefixing
    projectName: string,
    parentTaskId: number,
    date: string, // YYYY-MM-DD
    hours: number,
    description: string,
    client: string // NEW: Required 'Custom.Cliente'
): Promise<WorkItem> => {
    // orgUrl passed should already be clean (e.g. https://dev.azure.com/org)
    const url = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/workitems/$Linea?api-version=7.1-preview.3`;
    const parentUrl = `${orgUrl}/_apis/wit/workitems/${parentTaskId}`;

    // FIX: Append 20:00 UTC (which is 17:00 GMT-3) to the date if it's just a date string.
    // This prevents Azure DevOps from interpreting YYYY-MM-DD as 00:00 UTC, 
    // which often results in the date shifting to the previous day for GMT-3 users.
    const dateTimeValue = date.includes('T') ? date : `${date}T20:00:00Z`;

    // JSON Patch document
    const body = [
        {
            "op": "add",
            "path": "/fields/System.Title",
            "value": description
        },
        {
            "op": "add",
            "path": "/fields/Custom.Fechalinea",
            "value": dateTimeValue
        },
        {
            "op": "add",
            "path": "/fields/Custom.Horas",
            "value": hours
        },
        // MANDATORY FIELD FOR LINEA
        {
            "op": "add",
            "path": "/fields/Custom.Cliente",
            "value": client
        },
        {
            "op": "add",
            "path": "/relations/-",
            "value": {
                "rel": "System.LinkTypes.Hierarchy-Reverse",
                "url": parentUrl,
                "attributes": {
                    "comment": "Registrado via App"
                }
            }
        }
    ];

    return fetchAzureApi<WorkItem>(url, pat, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json-patch+json'
        },
        body: JSON.stringify(body)
    });
};

// --- GENERIC CREATE CHILD TASK (Week or Real Task) ---
export const createChildTask = async (
    pat: string,
    orgUrl: string,
    projectName: string,
    parentId: number,
    title: string,
    assignedTo: string, // Email or Display Name
    targetDate?: string, // YYYY-MM-DD
    estimate?: number
): Promise<WorkItem> => {
    // Type is always 'Task' based on user requirement (PBI -> Week(Task) -> Task(Task))
    const url = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/workitems/$Task?api-version=7.1-preview.3`;
    const parentUrl = `${orgUrl}/_apis/wit/workitems/${parentId}`;

    const body: any[] = [
        { "op": "add", "path": "/fields/System.Title", "value": title },
        { "op": "add", "path": "/relations/-", "value": {
            "rel": "System.LinkTypes.Hierarchy-Reverse",
            "url": parentUrl
        }}
    ];

    if (assignedTo) {
        body.push({ "op": "add", "path": "/fields/System.AssignedTo", "value": assignedTo });
    }

    if (targetDate) {
         // Use Custom.Fechaentrega or Microsoft.VSTS.Scheduling.TargetDate depending on config
         // Defaulting to Custom.Fechaentrega as used in KanbanBoard
         body.push({ "op": "add", "path": "/fields/Custom.Fechaentrega", "value": `${targetDate}T20:00:00Z` });
    }

    if (estimate !== undefined) {
        body.push({ "op": "add", "path": "/fields/Custom.Horasestimadasdetarea", "value": estimate });
        // Also set standard field for compatibility
        body.push({ "op": "add", "path": "/fields/Microsoft.VSTS.Scheduling.OriginalEstimate", "value": estimate });
    }

    return fetchAzureApi<WorkItem>(url, pat, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json-patch+json' },
        body: JSON.stringify(body)
    });
};

// --- NEW: Create Root Work Item (e.g. PBI) ---
export const createWorkItem = async (
    pat: string,
    orgUrl: string,
    projectName: string,
    type: string, // e.g. 'Product Backlog Item'
    title: string,
    assignedTo: string,
    date?: string
): Promise<WorkItem> => {
    const url = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/workitems/$${type}?api-version=7.1-preview.3`;

    const body: any[] = [
        { "op": "add", "path": "/fields/System.Title", "value": title }
    ];

    if (assignedTo) {
        body.push({ "op": "add", "path": "/fields/System.AssignedTo", "value": assignedTo });
    }
    
    // For PBI, 'date' might map to Custom.FechadeIngreso or Created Date (auto)
    if (date) {
         body.push({ "op": "add", "path": "/fields/Custom.FechadeIngreso", "value": `${date}T20:00:00Z` });
    }

    return fetchAzureApi<WorkItem>(url, pat, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json-patch+json' },
        body: JSON.stringify(body)
    });
};

// --- DELETE WORK ITEM ---
export const deleteWorkItem = async (pat: string, orgUrl: string, id: number): Promise<void> => {
    const url = `${orgUrl}/_apis/wit/workitems/${id}?api-version=7.1-preview.3`;
    await fetchAzureApi(url, pat, { method: 'DELETE' });
};

// --- NEW: Kanban Board Service ---
export const getKanbanTasks = async (pat: string, orgUrl: string, projectName: string): Promise<WorkItem[]> => {
    const wiqlUrl = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/wiql?api-version=7.1-preview.2`;
    
    // Get all Tasks and Bugs assigned to user, regardless of state
    const query = {
        query: "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] IN ('Task', 'Bug') AND [System.AssignedTo] = @me AND [System.State] <> 'Removed' ORDER BY [System.ChangedDate] DESC"
    };

    const wiqlResult = await fetchAzureApi<WiqlResponse>(wiqlUrl, pat, {
        method: 'POST',
        body: JSON.stringify(query)
    });

    if (!wiqlResult || !wiqlResult.workItems || wiqlResult.workItems.length === 0) {
        return [];
    }

    const ids = wiqlResult.workItems.map(item => item.id);
    // Updated fields to include custom date and hours for new card design
    return getWorkItemDetails(pat, orgUrl, ids, [
        'System.Title',
        'System.State',
        'System.WorkItemType',
        'System.AssignedTo',
        'System.Parent',
        'System.Tags',
        'Custom.Fechaentrega',
        'Custom.Horasestimadasdetarea',
        'Custom.Horas',
        'Custom.Cliente', // Needed for creating Lineas
        'Microsoft.VSTS.Common.StateChangeDate',
        'System.ChangedDate'
    ]);
};

export const getKanbanRealTasks = async (pat: string, orgUrl: string, projectName: string): Promise<WorkItem[]> => {
    // 1. Get all tasks assigned to me
    const tasks = await getKanbanTasks(pat, orgUrl, projectName);
    
    if (tasks.length === 0) return [];

    // 2. Extract unique parent IDs
    const parentIds = [...new Set(tasks.map(t => t.fields['System.Parent']).filter(id => !!id))];

    if (parentIds.length === 0) return tasks; // No parents, return all (though this is structurally weird for the user)

    // 3. Fetch parents to check their type
    const parents = await getWorkItemDetails(pat, orgUrl, parentIds, ['System.WorkItemType']);
    const parentTypeMap = new Map(parents.map(p => [p.id, p.fields['System.WorkItemType']]));

    // 4. Filter: Keep task ONLY if its parent is NOT a PBI/Feature. 
    // In the user's hierarchy: PBI -> Task(Week) -> Task(Real).
    // So we want tasks where parent is 'Task', and EXCLUDE tasks where parent is 'Product Backlog Item'.
    return tasks.filter(t => {
        const pId = t.fields['System.Parent'];
        if (!pId) return false; // Orphan task, probably not a real child task in this structure
        
        const parentType = parentTypeMap.get(pId);
        // If parent is a 'Task', then 't' is a child task (Real Task).
        // If parent is 'Product Backlog Item', then 't' is a Week Task.
        return parentType === 'Task';
    });
};

// --- NEW: Meta Data Service for Kanban ---
export const getWorkItemTypeStates = async (pat: string, orgUrl: string, projectName: string, typeName: string): Promise<string[]> => {
    const url = `${orgUrl}/${encodeURIComponent(projectName)}/_apis/wit/workitemtypes/${typeName}/states?api-version=7.1-preview.1`;
    const result = await fetchAzureApi<{ value: { name: string }[] }>(url, pat);
    return result?.value?.map(s => s.name) || [];
};
