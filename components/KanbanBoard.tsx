
import React, { useState, useMemo, useEffect } from 'react';
import { WorkItem } from '../types';
import { getKanbanRealTasks, updateWorkItemField, getWorkItemTypeStates, getWorkItemDetails, getBatchTaskSummaries } from '../services/azureDevopsService';
import { TimeEntryModal } from './TimeEntryModal';

interface KanbanBoardProps {
    pat: string;
    orgName: string;
    projectName: string;
    rootWorkItems: WorkItem[]; 
    onShowDetails: (item: WorkItem) => void;
}

type ColumnId = 'todo' | 'active' | 'done' | 'removed';

const COLUMNS: { id: ColumnId; title: string; states: string[]; color: string }[] = [
    { id: 'todo', title: 'Por Hacer', states: ['New', 'To Do', 'Proposed', 'Design'], color: 'border-gray-400' },
    { id: 'active', title: 'En Progreso', states: ['Active', 'In Progress', 'Committed', 'Started', 'Doing', 'Development', 'Testing'], color: 'border-blue-500' },
    { id: 'done', title: 'Finalizada', states: ['Done', 'Closed', 'Resolved', 'Completed'], color: 'border-green-500' },
    { id: 'removed', title: 'No Finalizada/Otros', states: ['Removed', 'Cut'], color: 'border-red-500' },
];

// Helper to map Azure State to Column ID
const getColumnId = (state: string): ColumnId => {
    const s = state.trim(); 
    for (const col of COLUMNS) {
        if (col.states.includes(s)) return col.id;
    }
    const lowerS = s.toLowerCase();
    for (const col of COLUMNS) {
        if (col.states.some(cs => cs.toLowerCase() === lowerS)) return col.id;
    }
    return 'todo'; 
};

// Helper for date formatting and coloring
const getDateInfo = (dateString?: string) => {
    if (!dateString) return null;
    const date = new Date(dateString);
    const today = new Date();
    today.setHours(0,0,0,0);
    const target = new Date(date);
    target.setHours(0,0,0,0);
    
    const isOverdue = target < today;
    const isToday = target.getTime() === today.getTime();
    
    const formatted = date.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' });
    
    return {
        formatted,
        isOverdue,
        isToday
    };
};

export const KanbanBoard: React.FC<KanbanBoardProps> = ({ pat, orgName, projectName, rootWorkItems, onShowDetails }) => {
    const [tasks, setTasks] = useState<WorkItem[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [validStatesByType, setValidStatesByType] = useState<Map<string, string[]>>(new Map());
    
    // Hierarchy Context Maps
    const [parentWeeks, setParentWeeks] = useState<Map<number, WorkItem>>(new Map());
    const [grandparentPbis, setGrandparentPbis] = useState<Map<number, WorkItem>>(new Map());

    // Hours Summary Map
    const [taskInvestedHours, setTaskInvestedHours] = useState<Map<number, number>>(new Map());

    // Filters
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedPbiFilter, setSelectedPbiFilter] = useState<string>('all');

    // Drag State
    const [draggedTaskId, setDraggedTaskId] = useState<number | null>(null);
    
    // Time Entry Modal State
    const [pendingTimeEntryTask, setPendingTimeEntryTask] = useState<WorkItem | null>(null);

    // Fetch Tasks & Hierarchy
    const fetchBoardData = async () => {
        setIsLoading(true);
        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            const items = await getKanbanRealTasks(pat, orgUrl, projectName);
            setTasks(items);

            // --- 1. Fetch Hierarchy for Cards Context ---
            // Step A: Get unique parent IDs (Weeks)
            const parentIds = [...new Set(items.map(t => t.fields['System.Parent']).filter(Boolean))];
            
            if (parentIds.length > 0) {
                // Step B: Fetch Weeks
                const weeks = await getWorkItemDetails(pat, orgUrl, parentIds, ['System.Title', 'System.Parent']);
                const weeksMap = new Map<number, WorkItem>();
                const grandparentIds = new Set<number>();

                weeks.forEach(w => {
                    weeksMap.set(w.id, w);
                    if (w.fields['System.Parent']) {
                        grandparentIds.add(w.fields['System.Parent']);
                    }
                });
                setParentWeeks(weeksMap);

                // Step C: Fetch PBIs (Grandparents)
                if (grandparentIds.size > 0) {
                    const pbis = await getWorkItemDetails(pat, orgUrl, Array.from(grandparentIds), ['System.Title']);
                    const pbisMap = new Map<number, WorkItem>();
                    pbis.forEach(p => pbisMap.set(p.id, p));
                    setGrandparentPbis(pbisMap);
                }
            }

            // --- 2. Fetch Hours Summaries (Batch) ---
            const taskIds = items.map(t => t.id);
            if (taskIds.length > 0) {
                const summaries = await getBatchTaskSummaries(pat, orgUrl, projectName, taskIds);
                setTaskInvestedHours(summaries);
            }

            // --- 3. Fetch Valid States ---
            const types = [...new Set(items.map(i => i.fields['System.WorkItemType']))];
            const statesMap = new Map<string, string[]>();
            await Promise.all(types.map(async (t) => {
                try {
                    const states = await getWorkItemTypeStates(pat, orgUrl, projectName, t);
                    statesMap.set(t, states);
                } catch (e) {
                    console.warn(`Could not fetch states for type ${t}`, e);
                }
            }));
            setValidStatesByType(statesMap);

        } catch (e) {
            setError("Error cargando el tablero.");
            console.error(e);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchBoardData();
    }, []);

    // Derived Data: Available PBIs for Filter Dropdown
    const availablePbis = useMemo(() => {
        return Array.from(grandparentPbis.values()).sort((a, b) => a.fields['System.Title'].localeCompare(b.fields['System.Title']));
    }, [grandparentPbis]);

    // Filter Logic
    const filteredTasks = useMemo(() => {
        return tasks.filter(t => {
            // Text Filter
            const matchesSearch = t.fields['System.Title'].toLowerCase().includes(searchTerm.toLowerCase()) ||
                                  t.id.toString().includes(searchTerm);
            if (!matchesSearch) return false;

            // PBI Filter
            if (selectedPbiFilter !== 'all') {
                const parentId = t.fields['System.Parent'];
                if (!parentId) return false;
                const parent = parentWeeks.get(parentId);
                if (!parent) return false;
                const grandparentId = parent.fields['System.Parent'];
                if (!grandparentId || grandparentId.toString() !== selectedPbiFilter) return false;
            }

            return true;
        });
    }, [tasks, searchTerm, selectedPbiFilter, parentWeeks]);

    // Grouping & Done Logic
    const columnsData = useMemo(() => {
        const cols = {
            todo: [] as WorkItem[],
            active: [] as WorkItem[],
            done: [] as WorkItem[],
            removed: [] as WorkItem[]
        };

        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

        filteredTasks.forEach(t => {
            const colId = getColumnId(t.fields['System.State']);
            
            // Logic for "Done" Column: Filter Last 7 Days
            if (colId === 'done') {
                const changeDateStr = t.fields['Microsoft.VSTS.Common.StateChangeDate'] || t.fields['System.ChangedDate'];
                if (changeDateStr) {
                    const changeDate = new Date(changeDateStr);
                    if (changeDate >= sevenDaysAgo) {
                        cols.done.push(t);
                    }
                }
            } else {
                cols[colId].push(t);
            }
        });

        // Sort "Done" column: Newest finished at top
        cols.done.sort((a, b) => {
            const dateA = new Date(a.fields['Microsoft.VSTS.Common.StateChangeDate'] || a.fields['System.ChangedDate'] || 0).getTime();
            const dateB = new Date(b.fields['Microsoft.VSTS.Common.StateChangeDate'] || b.fields['System.ChangedDate'] || 0).getTime();
            return dateB - dateA;
        });

        return cols;
    }, [filteredTasks]);


    // Drag Handlers
    const handleDragStart = (e: React.DragEvent, taskId: number) => {
        setDraggedTaskId(taskId);
        e.dataTransfer.effectAllowed = 'move';
    };

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault(); 
    };

    const handleDrop = async (e: React.DragEvent, targetColumnId: ColumnId) => {
        e.preventDefault();
        if (!draggedTaskId) return;

        const task = tasks.find(t => t.id === draggedTaskId);
        if (!task) return;

        const currentColumnId = getColumnId(task.fields['System.State']);
        if (currentColumnId === targetColumnId) return;

        if (targetColumnId === 'done') {
            setPendingTimeEntryTask(task);
        } else {
            const targetColumnDef = COLUMNS.find(c => c.id === targetColumnId);
            const validStates = validStatesByType.get(task.fields['System.WorkItemType']) || [];

            if (targetColumnDef) {
                const newState = targetColumnDef.states.find(s => validStates.includes(s)) || targetColumnDef.states[0];
                await updateTaskState(task.id, newState);
            }
        }
        
        setDraggedTaskId(null);
    };

    const updateTaskState = async (taskId: number, newState: string) => {
        const originalTasks = [...tasks];
        setTasks(prev => prev.map(t => t.id === taskId ? { 
            ...t, 
            fields: { 
                ...t.fields, 
                'System.State': newState,
                'Microsoft.VSTS.Common.StateChangeDate': new Date().toISOString() // Update local state time for immediate sorting effect
            } 
        } : t));

        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            await updateWorkItemField(pat, orgUrl, projectName, taskId, '/fields/System.State', newState);
        } catch (err) {
            console.error("Failed to update state", err);
            alert(`Error al actualizar el estado: ${err instanceof Error ? err.message : 'Desconocido'}`);
            setTasks(originalTasks);
        }
    };

    const handleTimeEntrySuccess = async () => {
        if (pendingTimeEntryTask) {
            const validStates = validStatesByType.get(pendingTimeEntryTask.fields['System.WorkItemType']) || [];
            const doneColumnDef = COLUMNS.find(c => c.id === 'done');
            
            let doneState = 'Done';
            if (doneColumnDef) {
                 doneState = doneColumnDef.states.find(s => validStates.includes(s)) || doneColumnDef.states[0];
            }

            await updateTaskState(pendingTimeEntryTask.id, doneState);
            setPendingTimeEntryTask(null);
            // Refresh board to get updated hours
            fetchBoardData();
        }
    };

    // Render Helper for Card Label
    const getTaskContextLabel = (task: WorkItem) => {
        const parentId = task.fields['System.Parent'];
        if (!parentId) return 'Huérfana';
        
        const parent = parentWeeks.get(parentId);
        if (!parent) return 'Cargando...';
        
        const grandparentId = parent.fields['System.Parent'];
        const grandparent = grandparentId ? grandparentPbis.get(grandparentId) : null;
        
        const pbiTitle = grandparent ? grandparent.fields['System.Title'] : 'Sin Proyecto';
        const weekTitle = parent.fields['System.Title'];

        return `${pbiTitle}  ➤  ${weekTitle}`;
    };

    return (
        <div className="h-[calc(100vh-140px)] flex flex-col animate-fade-in">
            {/* Toolbar */}
            <div className="flex flex-col sm:flex-row gap-4 mb-4 p-4 bg-light-card dark:bg-dark-card rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 items-end">
                 <div className="w-full sm:w-1/3">
                     <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">Filtrar por Proyecto (PBI)</label>
                     <select 
                        value={selectedPbiFilter}
                        onChange={(e) => setSelectedPbiFilter(e.target.value)}
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-1 focus:ring-brand-primary text-sm"
                     >
                         <option value="all">Todos los Proyectos</option>
                         {availablePbis.map(pbi => (
                             <option key={pbi.id} value={pbi.id}>{pbi.fields['System.Title']}</option>
                         ))}
                     </select>
                 </div>

                <div className="flex-1 w-full">
                     <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">Buscar Tarea</label>
                    <input
                        type="text"
                        placeholder="ID o Título..."
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-1 focus:ring-brand-primary"
                    />
                </div>
                <div>
                    <button 
                        onClick={fetchBoardData}
                        className="px-4 py-2 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-md transition-colors flex items-center gap-2"
                        title="Recargar Tablero"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" className={`h-5 w-5 ${isLoading ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                    </button>
                </div>
            </div>

            {/* Board Area */}
            <div className="flex-1 overflow-x-auto overflow-y-hidden">
                <div className="flex h-full gap-4 min-w-[1000px]">
                    {COLUMNS.map(col => (
                        <div 
                            key={col.id}
                            className={`flex-1 flex flex-col bg-gray-100 dark:bg-gray-900/50 rounded-lg border-t-4 ${col.color} min-w-[280px]`}
                            onDragOver={handleDragOver}
                            onDrop={(e) => handleDrop(e, col.id)}
                        >
                            <div className="p-3 font-bold text-gray-700 dark:text-gray-200 flex justify-between items-center bg-light-card dark:bg-dark-card rounded-t-sm shadow-sm mb-2 mx-1 mt-1">
                                <span>{col.title}</span>
                                <span className="text-xs bg-gray-200 dark:bg-gray-700 px-2 py-0.5 rounded-full">{columnsData[col.id].length}</span>
                            </div>
                            
                            <div className="flex-1 overflow-y-auto p-2 space-y-3">
                                {columnsData[col.id].map(task => {
                                    const dateInfo = getDateInfo(task.fields['Custom.Fechaentrega']);
                                    const estimated = (task.fields['Custom.Horasestimadasdetarea'] as number) || 0;
                                    // Use summary map for invested hours (calculated from child Lineas)
                                    const invested = taskInvestedHours.get(task.id) || 0;

                                    return (
                                        <div
                                            key={task.id}
                                            draggable
                                            onDragStart={(e) => handleDragStart(e, task.id)}
                                            onClick={() => onShowDetails(task)}
                                            className="bg-light-card dark:bg-dark-card p-3 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 cursor-grab hover:shadow-md hover:-translate-y-0.5 transition-all group"
                                        >
                                            {/* Context Header */}
                                            <div className="mb-2 pb-2 border-b border-gray-100 dark:border-gray-700/50">
                                                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 truncate" title={getTaskContextLabel(task)}>
                                                    {getTaskContextLabel(task)}
                                                </p>
                                            </div>

                                            {/* Title */}
                                            <p className="text-base font-bold text-gray-800 dark:text-gray-100 mb-3 leading-tight">
                                                {task.fields['System.Title']}
                                            </p>

                                            {/* Info Row: Date & Hours */}
                                            <div className="flex justify-between items-center mt-3">
                                                {dateInfo ? (
                                                    <div className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase flex items-center gap-1 ${
                                                        dateInfo.isOverdue ? 'bg-red-100 text-red-700 border border-red-200' :
                                                        dateInfo.isToday ? 'bg-orange-100 text-orange-700 border border-orange-200' :
                                                        'bg-gray-100 text-gray-600 border border-gray-200'
                                                    }`}>
                                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                                        </svg>
                                                        {dateInfo.formatted}
                                                    </div>
                                                ) : (
                                                    <span className="text-[10px] text-gray-400 italic">Sin fecha</span>
                                                )}

                                                <div className="flex items-center gap-2 text-xs bg-gray-50 dark:bg-gray-800/50 px-2 py-0.5 rounded border border-gray-200 dark:border-gray-700">
                                                    <div title="Estimadas" className="flex items-center gap-1 text-gray-500">
                                                        <span>Est:</span>
                                                        <span className="font-bold text-gray-700 dark:text-gray-300">{estimated}h</span>
                                                    </div>
                                                    <div className="w-px h-3 bg-gray-300"></div>
                                                    <div title="Cargadas" className="flex items-center gap-1 text-gray-500">
                                                        <span>Carg:</span>
                                                        <span className={`font-bold ${invested > estimated ? 'text-red-500' : 'text-green-600'}`}>{invested}h</span>
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Footer: ID & Avatar */}
                                            <div className="flex justify-between items-end mt-3 pt-2">
                                                <span className="text-[10px] font-mono text-gray-400">#{task.id}</span>
                                                <div className="w-6 h-6 rounded-full bg-brand-primary/10 flex items-center justify-center text-[10px] font-bold text-brand-primary ring-2 ring-white dark:ring-gray-800" title={task.fields['System.AssignedTo']?.displayName}>
                                                    {task.fields['System.AssignedTo']?.displayName?.charAt(0) || '?'}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                                {col.id === 'done' && columnsData.done.length > 0 && (
                                    <div className="text-center text-xs text-gray-400 py-2 italic">
                                        Mostrando tareas finalizadas en los últimos 7 días.
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {/* Time Entry Modal */}
            {pendingTimeEntryTask && (
                <TimeEntryModal
                    task={pendingTimeEntryTask}
                    pat={pat}
                    orgName={orgName}
                    projectName={projectName}
                    onSuccess={handleTimeEntrySuccess}
                    onCancel={() => setPendingTimeEntryTask(null)}
                />
            )}
        </div>
    );
};
