
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { WorkItem } from '../types';
import { getInitialWorkItems, getDirectChildWorkItems, deleteWorkItem, createWorkItem } from '../services/azureDevopsService';
import { CreateChildModal } from './CreateChildModal';

interface HierarchyManagerViewProps {
    pat: string;
    orgName: string;
    projectName: string;
    onShowDetails: (item: WorkItem) => void;
}

const LoadingSpinner = () => (
    <div className="flex justify-center p-4">
        <svg className="animate-spin h-6 w-6 text-brand-primary" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
        </svg>
    </div>
);

export const HierarchyManagerView: React.FC<HierarchyManagerViewProps> = ({ pat, orgName, projectName, onShowDetails }) => {
    // --- Data State ---
    const [pbis, setPbis] = useState<WorkItem[]>([]);
    const [weeks, setWeeks] = useState<WorkItem[]>([]);
    const [tasks, setTasks] = useState<WorkItem[]>([]);

    // --- Selection State ---
    const [selectedPbiId, setSelectedPbiId] = useState<number | null>(null);
    const [selectedWeekId, setSelectedWeekId] = useState<number | null>(null);

    // --- Loading State ---
    const [isLoadingPbis, setIsLoadingPbis] = useState(false);
    const [isLoadingWeeks, setIsLoadingWeeks] = useState(false);
    const [isLoadingTasks, setIsLoadingTasks] = useState(false);

    // --- Modal State ---
    // 'type' determines if we are creating a PBI (root), a Week (child of PBI), or a Task (child of Week)
    const [createModalConfig, setCreateModalConfig] = useState<{ 
        isOpen: boolean; 
        parentId: number | null; 
        parentTitle: string;
        childType: 'Product Backlog Item' | 'Week' | 'Task'; // 'Week' is technically a Task but contextually different
    } | null>(null);

    // 1. Fetch PBIs on Mount
    const fetchPbis = useCallback(async () => {
        setIsLoadingPbis(true);
        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            const items = await getInitialWorkItems(pat, orgUrl, projectName);
            setPbis(items);
        } catch (error) {
            console.error("Error fetching PBIs", error);
        } finally {
            setIsLoadingPbis(false);
        }
    }, [pat, orgName, projectName]);

    useEffect(() => {
        fetchPbis();
    }, [fetchPbis]);

    // 2. Fetch Weeks when PBI Selected
    const fetchWeeks = useCallback(async (pbiId: number) => {
        setIsLoadingWeeks(true);
        setWeeks([]);
        setTasks([]); // Clear tasks when changing PBI
        setSelectedWeekId(null);
        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            const children = await getDirectChildWorkItems(pat, orgUrl, projectName, [pbiId]);
            // Filter assuming Weeks are Tasks directly under PBI
            const weekItems = children.filter(c => c.fields['System.WorkItemType'] === 'Task');
            // Sort by Title or ID
            weekItems.sort((a, b) => a.fields['System.Title'].localeCompare(b.fields['System.Title']));
            setWeeks(weekItems);
        } catch (error) {
            console.error("Error fetching weeks", error);
        } finally {
            setIsLoadingWeeks(false);
        }
    }, [pat, orgName, projectName]);

    // 3. Fetch Tasks when Week Selected
    const fetchTasks = useCallback(async (weekId: number) => {
        setIsLoadingTasks(true);
        setTasks([]);
        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            const children = await getDirectChildWorkItems(pat, orgUrl, projectName, [weekId]);
            // Filter: Real tasks under a Week-Task. Also EXCLUDE the week itself if returned.
            const taskItems = children.filter(c => c.fields['System.WorkItemType'] === 'Task' && c.id !== weekId);
            setTasks(taskItems);
        } catch (error) {
            console.error("Error fetching tasks", error);
        } finally {
            setIsLoadingTasks(false);
        }
    }, [pat, orgName, projectName]);

    // --- Handlers ---

    const handlePbiClick = (id: number) => {
        if (selectedPbiId === id) return;
        setSelectedPbiId(id);
        fetchWeeks(id);
    };

    const handleWeekClick = (id: number) => {
        if (selectedWeekId === id) return;
        setSelectedWeekId(id);
        fetchTasks(id);
    };

    const handleDelete = async (id: number, level: 'pbi' | 'week' | 'task') => {
        if (!window.confirm("¿Estás seguro de eliminar este elemento? Se borrarán sus hijos también.")) return;
        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            await deleteWorkItem(pat, orgUrl, id);
            
            // Refresh correct list
            if (level === 'pbi') fetchPbis();
            if (level === 'week' && selectedPbiId) fetchWeeks(selectedPbiId);
            if (level === 'task' && selectedWeekId) fetchTasks(selectedWeekId);
        } catch (e) {
            alert("Error al eliminar.");
        }
    };

    const openCreateModal = (level: 'pbi' | 'week' | 'task') => {
        if (level === 'pbi') {
            setCreateModalConfig({
                isOpen: true,
                parentId: null,
                parentTitle: 'Raíz',
                childType: 'Product Backlog Item'
            });
        } else if (level === 'week' && selectedPbiId) {
            const parent = pbis.find(p => p.id === selectedPbiId);
            setCreateModalConfig({
                isOpen: true,
                parentId: selectedPbiId,
                parentTitle: parent?.fields['System.Title'] || '',
                childType: 'Week'
            });
        } else if (level === 'task' && selectedWeekId) {
            const parent = weeks.find(w => w.id === selectedWeekId);
            setCreateModalConfig({
                isOpen: true,
                parentId: selectedWeekId,
                parentTitle: parent?.fields['System.Title'] || '',
                childType: 'Task'
            });
        }
    };

    const handleCreateSuccess = () => {
        if (!createModalConfig) return;
        const type = createModalConfig.childType;
        setCreateModalConfig(null);

        if (type === 'Product Backlog Item') fetchPbis();
        if (type === 'Week' && selectedPbiId) fetchWeeks(selectedPbiId);
        if (type === 'Task' && selectedWeekId) fetchTasks(selectedWeekId);
    };

    // Extract all unique assignees seen so far to help the modal
    const availableAssignees = useMemo(() => {
        const users = new Set<string>();
        const collect = (list: WorkItem[]) => {
            list.forEach(item => {
                if (item.fields['System.AssignedTo']?.displayName) {
                    users.add(item.fields['System.AssignedTo'].displayName);
                }
            });
        };
        collect(pbis);
        collect(weeks);
        collect(tasks);
        return Array.from(users).sort();
    }, [pbis, weeks, tasks]);

    // Helper to render list items
    const renderListItem = (
        item: WorkItem, 
        isSelected: boolean, 
        onClick: () => void, 
        onDelete: () => void,
        iconColor: string,
        showStatus: boolean = true
    ) => (
        <div 
            className={`
                group flex items-center justify-between p-3 rounded-lg cursor-pointer transition-all mb-2 border
                ${isSelected 
                    ? 'bg-blue-50 dark:bg-blue-900/30 border-blue-300 dark:border-blue-700 shadow-sm' 
                    : 'bg-white dark:bg-dark-card border-transparent hover:bg-gray-50 dark:hover:bg-gray-800 hover:border-gray-200'
                }
            `}
            onClick={onClick}
        >
            <div className="flex items-center gap-3 overflow-hidden">
                <div className={`w-2 h-2 rounded-full flex-shrink-0 ${iconColor}`}></div>
                <div className="flex flex-col overflow-hidden">
                    <span className={`text-sm font-medium truncate ${isSelected ? 'text-blue-700 dark:text-blue-200' : 'text-gray-700 dark:text-gray-300'}`}>
                        {item.fields['System.Title']}
                    </span>
                    <div className="flex items-center gap-2">
                        <span className="text-[10px] text-gray-400 font-mono">#{item.id}</span>
                        {showStatus && (
                            <span className="text-[10px] px-1.5 py-0.5 bg-gray-100 dark:bg-gray-700 rounded text-gray-500 dark:text-gray-400">
                                {item.fields['System.State']}
                            </span>
                        )}
                    </div>
                </div>
            </div>
            
            <div className="flex items-center opacity-0 group-hover:opacity-100 transition-opacity gap-1">
                <button 
                    onClick={(e) => { e.stopPropagation(); onShowDetails(item); }}
                    className="p-1.5 text-gray-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded"
                    title="Ver Detalles"
                >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                </button>
                <button 
                    onClick={(e) => { e.stopPropagation(); onDelete(); }}
                    className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded"
                    title="Eliminar"
                >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                </button>
            </div>
        </div>
    );

    return (
        <div className="h-[calc(100vh-140px)] flex flex-col animate-fade-in">
            <div className="flex-none mb-4">
                <h2 className="text-xl font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 text-brand-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
                    </svg>
                    Gestor de Jerarquía
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">Navega y crea la estructura: Proyectos &gt; Semanas &gt; Tareas.</p>
            </div>

            <div className="flex-1 flex gap-4 overflow-hidden min-h-0">
                
                {/* COL 1: Projects (PBIs) */}
                <div className="flex-1 flex flex-col bg-gray-50 dark:bg-gray-900/30 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden">
                    <div className="p-3 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-card flex justify-between items-center">
                        <span className="font-bold text-blue-700 dark:text-blue-300 uppercase text-xs tracking-wider">1. Proyectos</span>
                        {/* Removed Create Button for Projects as requested */}
                    </div>
                    <div className="flex-1 overflow-y-auto p-2">
                        {isLoadingPbis ? <LoadingSpinner /> : (
                            pbis.map(item => renderListItem(
                                item, 
                                selectedPbiId === item.id, 
                                () => handlePbiClick(item.id), 
                                () => handleDelete(item.id, 'pbi'),
                                'bg-blue-500'
                            ))
                        )}
                        {pbis.length === 0 && !isLoadingPbis && <p className="text-center text-xs text-gray-400 mt-4">No hay proyectos.</p>}
                    </div>
                </div>

                {/* COL 2: Weeks */}
                <div className="flex-1 flex flex-col bg-gray-50 dark:bg-gray-900/30 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden">
                    <div className="p-3 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-card flex justify-between items-center">
                        <span className="font-bold text-indigo-700 dark:text-indigo-300 uppercase text-xs tracking-wider">2. Semanas</span>
                        <button 
                            onClick={() => openCreateModal('week')}
                            disabled={!selectedPbiId}
                            className="text-xs bg-indigo-100 hover:bg-indigo-200 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-200 px-2 py-1 rounded font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            + Semana
                        </button>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2 relative">
                        {!selectedPbiId ? (
                            <div className="absolute inset-0 flex items-center justify-center text-gray-400 text-sm italic px-4 text-center">
                                Selecciona un Proyecto para ver sus semanas.
                            </div>
                        ) : isLoadingWeeks ? <LoadingSpinner /> : (
                            weeks.length === 0 ? (
                                <div className="text-center text-xs text-gray-400 mt-4">No hay semanas creadas.</div>
                            ) : (
                                weeks.map(item => renderListItem(
                                    item, 
                                    selectedWeekId === item.id, 
                                    () => handleWeekClick(item.id), 
                                    () => handleDelete(item.id, 'week'),
                                    'bg-indigo-500'
                                ))
                            )
                        )}
                    </div>
                </div>

                {/* COL 3: Tasks */}
                <div className="flex-1 flex flex-col bg-gray-50 dark:bg-gray-900/30 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden">
                    <div className="p-3 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-card flex justify-between items-center">
                        <span className="font-bold text-green-700 dark:text-green-300 uppercase text-xs tracking-wider">3. Tareas</span>
                        <button 
                            onClick={() => openCreateModal('task')}
                            disabled={!selectedWeekId}
                            className="text-xs bg-green-100 hover:bg-green-200 dark:bg-green-900/50 text-green-700 dark:text-green-200 px-2 py-1 rounded font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            + Tarea
                        </button>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2 relative">
                        {!selectedWeekId ? (
                            <div className="absolute inset-0 flex items-center justify-center text-gray-400 text-sm italic px-4 text-center">
                                Selecciona una Semana para ver sus tareas.
                            </div>
                        ) : isLoadingTasks ? <LoadingSpinner /> : (
                            tasks.length === 0 ? (
                                <div className="text-center text-xs text-gray-400 mt-4">No hay tareas en esta semana.</div>
                            ) : (
                                tasks.map(item => {
                                    // Special render for Task to show hours
                                    const estimated = (item.fields['Custom.Horasestimadasdetarea'] as number) || 0;
                                    return (
                                        <div 
                                            key={item.id}
                                            className="group bg-white dark:bg-dark-card border border-gray-200 dark:border-gray-700 rounded-lg p-3 mb-2 hover:shadow-md transition-all flex flex-col cursor-pointer"
                                            onClick={() => onShowDetails(item)}
                                        >
                                            <div className="flex justify-between items-start">
                                                <span className="text-sm font-medium text-gray-800 dark:text-gray-200 line-clamp-2">{item.fields['System.Title']}</span>
                                                <button 
                                                    onClick={(e) => { e.stopPropagation(); handleDelete(item.id, 'task'); }}
                                                    className="text-gray-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                                                >
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                                    </svg>
                                                </button>
                                            </div>
                                            <div className="mt-2 flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-[10px] text-gray-400">#{item.id}</span>
                                                    <span className={`text-[10px] px-1.5 py-0.5 rounded ${
                                                        item.fields['System.State'] === 'Done' ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'
                                                    }`}>
                                                        {item.fields['System.State']}
                                                    </span>
                                                </div>
                                                <div className="text-xs font-bold text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 px-2 py-0.5 rounded">
                                                    {estimated}h
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })
                            )
                        )}
                    </div>
                </div>
            </div>

            {/* Modal reuse */}
            {createModalConfig && (
                <CreateChildModal
                    parentItem={{ 
                        id: createModalConfig.parentId || 0, // 0 if root
                        title: createModalConfig.parentTitle,
                        type: createModalConfig.childType === 'Week' ? 'Product Backlog Item' : 'Task' // Mocking type for display logic
                    }}
                    currentUserDisplayName="" // We let the modal handle default selection if availableAssignees has items
                    pat={pat}
                    orgName={orgName}
                    projectName={projectName}
                    onSuccess={handleCreateSuccess}
                    onCancel={() => setCreateModalConfig(null)}
                    // Specific prop to handle root creation vs child creation
                    isRootPbi={createModalConfig.childType === 'Product Backlog Item'}
                    forceChildType={createModalConfig.childType === 'Week' ? 'Task' : undefined} 
                    availableAssignees={availableAssignees}
                />
            )}
        </div>
    );
};
