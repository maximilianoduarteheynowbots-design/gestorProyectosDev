
import React, { useState, useEffect, useMemo } from 'react';
import { WorkItem } from '../types';
import { 
    getInitialWorkItems, 
    getDirectChildWorkItems, 
    createLineaWorkItem, 
    getSingleTaskDescendantHourSummary,
    getWorkItemDetails
} from '../services/azureDevopsService';

interface TimeEntryViewProps {
    pat: string;
    orgName: string;
    projectName: string;
}

interface TaskStats {
    estimated: number;
    invested: number;
}

// Helper to get current date in GMT-3 (YYYY-MM-DD)
const getTodayGmt3 = (): string => {
    const now = new Date();
    // 1. Get UTC time in milliseconds
    const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
    // 2. Subtract 3 hours for GMT-3
    const gmt3 = new Date(utc + (3600000 * -3));
    // 3. Return ISO string date part
    return gmt3.toISOString().split('T')[0];
};

export const TimeEntryView: React.FC<TimeEntryViewProps> = ({ pat, orgName, projectName }) => {
    // --- Hierarchy Data ---
    const [projects, setProjects] = useState<WorkItem[]>([]); // Level 1: PBIs
    const [weeks, setWeeks] = useState<WorkItem[]>([]);       // Level 2: Tasks (acting as Weeks)
    const [tasks, setTasks] = useState<WorkItem[]>([]);       // Level 3: Tasks (Real Tasks)
    
    // --- Selections ---
    const [selectedProject, setSelectedProject] = useState<WorkItem | null>(null);
    const [selectedWeek, setSelectedWeek] = useState<WorkItem | null>(null);
    const [selectedTask, setSelectedTask] = useState<WorkItem | null>(null);
    
    // --- Live Data ---
    const [taskStats, setTaskStats] = useState<TaskStats | null>(null);
    const [isLoadingStats, setIsLoadingStats] = useState(false);

    // --- Form State ---
    const [hours, setHours] = useState<number | ''>('');
    // Initialize with GMT-3 date
    const [date, setDate] = useState<string>(getTodayGmt3());
    const [description, setDescription] = useState('');
    const [client, setClient] = useState(''); 

    // --- UI State ---
    const [isLoadingProjects, setIsLoadingProjects] = useState(false);
    const [isLoadingWeeks, setIsLoadingWeeks] = useState(false);
    const [isLoadingTasks, setIsLoadingTasks] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [successMessage, setSuccessMessage] = useState<string | null>(null);

    // 1. Load Projects (PBIs)
    useEffect(() => {
        const fetchProjects = async () => {
            setIsLoadingProjects(true);
            try {
                const orgUrl = `https://dev.azure.com/${orgName}`;
                // Fetch PBIs assigned to user (System.AssignedTo = @me)
                const pbis = await getInitialWorkItems(pat, orgUrl, projectName);
                setProjects(pbis);
            } catch (err) {
                setError(err instanceof Error ? err.message : "Error al cargar proyectos.");
            } finally {
                setIsLoadingProjects(false);
            }
        };
        fetchProjects();
    }, [pat, orgName, projectName]);

    // 2. Load Weeks (Children of Project)
    useEffect(() => {
        if (!selectedProject) {
            setWeeks([]);
            setSelectedWeek(null);
            setSelectedTask(null);
            return;
        }

        const fetchWeeks = async () => {
            setIsLoadingWeeks(true);
            setWeeks([]);
            try {
                const orgUrl = `https://dev.azure.com/${orgName}`;
                const children = await getDirectChildWorkItems(pat, orgUrl, projectName, [selectedProject.id]);
                // Assuming Weeks are Tasks. We filter generally, but typically these are Tasks under PBI.
                const validWeeks = children.filter(c => c.fields['System.WorkItemType'] === 'Task');
                // Sort by ID descending (assuming newer weeks have higher IDs) or Title
                validWeeks.sort((a, b) => b.id - a.id);
                setWeeks(validWeeks);
                
                // Auto-set client from Project if available
                if (selectedProject.fields['Custom.Cliente']) {
                    setClient(selectedProject.fields['Custom.Cliente']);
                }
            } catch (err) {
                console.error(err);
                setError("Error al cargar las semanas.");
            } finally {
                setIsLoadingWeeks(false);
            }
        };

        fetchWeeks();
    }, [selectedProject, pat, orgName, projectName]);

    // 3. Load Tasks (Children of Week)
    useEffect(() => {
        if (!selectedWeek) {
            setTasks([]);
            setSelectedTask(null);
            return;
        }

        const fetchTasks = async () => {
            setIsLoadingTasks(true);
            setTasks([]);
            try {
                const orgUrl = `https://dev.azure.com/${orgName}`;
                const children = await getDirectChildWorkItems(pat, orgUrl, projectName, [selectedWeek.id]);
                const validTasks = children.filter(c => c.fields['System.WorkItemType'] === 'Task');
                setTasks(validTasks);

                // If Week has specific client override, use it
                if (selectedWeek.fields['Custom.Cliente']) {
                    setClient(selectedWeek.fields['Custom.Cliente']);
                }
            } catch (err) {
                console.error(err);
                setError("Error al cargar las tareas.");
            } finally {
                setIsLoadingTasks(false);
            }
        };

        fetchTasks();
    }, [selectedWeek, pat, orgName, projectName]);

    // 4. Load Live Stats for Selected Task
    useEffect(() => {
        if (!selectedTask) {
            setTaskStats(null);
            return;
        }

        const fetchStats = async () => {
            setIsLoadingStats(true);
            try {
                const orgUrl = `https://dev.azure.com/${orgName}`;
                
                // Get Invested (Sum of Lineas)
                const summary = await getSingleTaskDescendantHourSummary(pat, orgUrl, projectName, selectedTask.id);
                
                // Get Estimated (from the task itself)
                // Need to refresh task details to ensure we have the latest estimate field
                const [freshTask] = await getWorkItemDetails(pat, orgUrl, [selectedTask.id], ['Custom.Horasestimadasdetarea', 'Microsoft.VSTS.Scheduling.OriginalEstimate', 'Custom.Cliente']);
                
                const estimated = (freshTask.fields['Custom.Horasestimadasdetarea'] as number) || 
                                  (freshTask.fields['Microsoft.VSTS.Scheduling.OriginalEstimate'] as number) || 0;

                setTaskStats({
                    estimated: estimated,
                    invested: summary.invested
                });

                // Specific Client override from task
                if (freshTask.fields['Custom.Cliente']) {
                    setClient(freshTask.fields['Custom.Cliente']);
                }

            } catch (e) {
                console.error("Error loading stats", e);
            } finally {
                setIsLoadingStats(false);
            }
        };

        fetchStats();
    }, [selectedTask, pat, orgName, projectName]);


    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedTask || !hours || !description || !date || !client) {
            setError("Por favor completa todos los campos, incluyendo el Cliente.");
            return;
        }

        setIsSubmitting(true);
        setError(null);
        setSuccessMessage(null);

        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            await createLineaWorkItem(
                pat,
                orgUrl, // Full URL passed
                projectName,
                selectedTask.id,
                date,
                Number(hours),
                description,
                client
            );

            setSuccessMessage("¡Horas registradas correctamente!");
            // Update stats immediately
            setTaskStats(prev => prev ? ({ ...prev, invested: prev.invested + Number(hours) }) : null);
            
            // Clear input fields but keep selections
            setHours('');
            setDescription('');
            
        } catch (err) {
            console.error(err);
            setError(err instanceof Error ? err.message : "Error al crear el registro.");
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="max-w-3xl mx-auto animate-fade-in pb-10">
            <div className="bg-light-card dark:bg-dark-card p-6 rounded-lg shadow-md border border-gray-200 dark:border-gray-700">
                <h2 className="text-xl font-bold text-brand-primary mb-6 flex items-center gap-2">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    Cargar Horas (Árbol de Tareas)
                </h2>

                {error && (
                    <div className="mb-4 p-3 bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 rounded-lg text-sm border border-red-200 dark:border-red-800">
                        {error}
                    </div>
                )}

                {successMessage && (
                    <div className="mb-4 p-3 bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 rounded-lg text-sm border border-green-200 dark:border-green-800">
                        {successMessage}
                    </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-6">
                    
                    {/* LEVEL 1: PROJECT (PBI) */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">1. Proyecto</label>
                        <select
                            value={selectedProject ? selectedProject.id : ''}
                            onChange={(e) => {
                                const p = projects.find(f => f.id === Number(e.target.value));
                                setSelectedProject(p || null);
                                setSelectedWeek(null);
                                setSelectedTask(null);
                            }}
                            disabled={isLoadingProjects || isSubmitting}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                        >
                            <option value="">-- Selecciona el Proyecto --</option>
                            {projects.map(p => (
                                <option key={p.id} value={p.id}>
                                    #{p.id} - {p.fields['System.Title']}
                                </option>
                            ))}
                        </select>
                        {isLoadingProjects && <p className="text-xs text-gray-500 mt-1">Cargando proyectos...</p>}
                    </div>

                    {/* LEVEL 2: WEEK (Task) */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">2. Semana</label>
                        <select
                            value={selectedWeek ? selectedWeek.id : ''}
                            onChange={(e) => {
                                const w = weeks.find(p => p.id === Number(e.target.value));
                                setSelectedWeek(w || null);
                                setSelectedTask(null);
                            }}
                            disabled={!selectedProject || isLoadingWeeks || isSubmitting}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary disabled:opacity-50"
                        >
                            <option value="">-- Selecciona la Semana --</option>
                            {weeks.map(w => (
                                <option key={w.id} value={w.id}>
                                    {w.fields['System.Title']}
                                </option>
                            ))}
                        </select>
                         {!selectedProject && <p className="text-xs text-gray-400 mt-1">Selecciona un proyecto primero.</p>}
                         {selectedProject && !isLoadingWeeks && weeks.length === 0 && <p className="text-xs text-orange-500 mt-1">No hay semanas cargadas en este proyecto.</p>}
                    </div>

                    {/* LEVEL 3: TASK (Real Task) */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">3. Tarea</label>
                        <select
                            value={selectedTask ? selectedTask.id : ''}
                            onChange={(e) => {
                                const t = tasks.find(item => item.id === Number(e.target.value));
                                setSelectedTask(t || null);
                            }}
                            disabled={!selectedWeek || isLoadingTasks || isSubmitting}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary disabled:opacity-50"
                        >
                            <option value="">-- Selecciona la Tarea --</option>
                            {tasks.map(t => (
                                <option key={t.id} value={t.id}>
                                    #{t.id} - {t.fields['System.Title']}
                                </option>
                            ))}
                        </select>
                        {isLoadingTasks && <p className="text-xs text-gray-500 mt-1">Cargando tareas...</p>}
                        {selectedWeek && !isLoadingTasks && tasks.length === 0 && (
                            <p className="text-xs text-red-500 mt-1">Esta semana no tiene tareas hijas.</p>
                        )}
                    </div>

                    {/* LIVE STATS PANEL */}
                    {selectedTask && (
                        <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-md p-4 flex flex-col sm:flex-row justify-between items-center gap-4 animate-fade-in">
                            <div>
                                <p className="text-sm font-bold text-blue-800 dark:text-blue-300">Estado de Tarea #{selectedTask.id}</p>
                                <p className="text-xs text-blue-600 dark:text-blue-400">{selectedTask.fields['System.Title']}</p>
                            </div>
                            
                            <div className="flex items-center gap-6">
                                <div className="text-center">
                                    <p className="text-xs uppercase text-gray-500 dark:text-gray-400 font-bold">Programado</p>
                                    <p className="text-lg font-bold text-gray-800 dark:text-gray-200">
                                        {isLoadingStats ? '...' : (taskStats?.estimated ?? 0)}h
                                    </p>
                                </div>
                                <div className="text-center">
                                    <p className="text-xs uppercase text-gray-500 dark:text-gray-400 font-bold">Cargado</p>
                                    <p className={`text-lg font-bold ${taskStats && taskStats.invested > taskStats.estimated ? 'text-red-500' : 'text-green-600'}`}>
                                        {isLoadingStats ? '...' : (taskStats?.invested ?? 0)}h
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}
                    
                    {/* CLIENTE */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">4. Cliente (Automático)</label>
                        <input
                            type="text"
                            value={client}
                            readOnly
                            disabled
                            placeholder="Se cargará automáticamente"
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 cursor-not-allowed focus:outline-none"
                        />
                        <p className="text-xs text-gray-500 mt-1">Heredado automáticamente del árbol superior.</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">5. Fecha (GMT-3)</label>
                            <input
                                type="date"
                                value={date}
                                onChange={(e) => setDate(e.target.value)}
                                disabled={isSubmitting}
                                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                                required
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">6. Horas a cargar</label>
                            <input
                                type="number"
                                min="0.1"
                                step="0.1"
                                placeholder="Ej: 1.5"
                                value={hours}
                                onChange={(e) => setHours(e.target.value === '' ? '' : Number(e.target.value))}
                                disabled={isSubmitting}
                                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                                required
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">7. Descripción del Trabajo</label>
                        <textarea
                            rows={3}
                            placeholder="¿Qué hiciste hoy?"
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            disabled={isSubmitting}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                            required
                        />
                    </div>

                    <button
                        type="submit"
                        disabled={!selectedTask || isSubmitting}
                        className="w-full bg-brand-primary hover:bg-brand-secondary text-white font-bold py-3 px-4 rounded-lg transition-colors shadow-md disabled:bg-gray-400 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                    >
                        {isSubmitting ? (
                            <>
                                <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                </svg>
                                Registrando...
                            </>
                        ) : (
                            "Registrar Horas"
                        )}
                    </button>
                </form>
            </div>
        </div>
    );
};
