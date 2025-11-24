
import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { PatInput } from './components/PatInput';
import { getInitialWorkItems, getWorkItemDetails, getWorkItemComments, getDescendantHourSummary, getDescendantLineas, getSingleTaskDescendantHourSummary, getUserProfile } from './services/azureDevopsService';
import { type WorkItem, type NavigationLevel, type Filters, type TaskSummary, type Comment, type DashboardFilters, type DashboardSort, type ChildTaskFilters } from './types';
import { WorkItemDetailModal } from './components/WorkItemDetailModal';
import { Dashboard } from './components/Dashboard';
import { FeatureTreeView } from './components/FeatureTreeView';
import { TimesheetView } from './components/TimesheetView';
import { TimeEntryView } from './components/TimeEntryView';
import { ComingSoon } from './components/ComingSoon';
import { WeeklyPlannerView } from './components/WeeklyPlannerView';
import { ProjectForecastView } from './components/ProjectForecastView';
import { AllChildTasksViewer } from './components/AllChildTasksViewer';
import { TaskAnalysisView } from './components/TaskAnalysisView';
import { ProfitabilityCalculatorView } from './components/ProfitabilityCalculatorView';
import { OgmaScriptDocsView } from './components/OgmaScriptDocsView';
import { KanbanBoard } from './components/KanbanBoard';
import { HierarchyManagerView } from './components/HierarchyManagerView';

// Define Application Views
type View = 
    // Gestión
    | 'dashboard' 
    | 'hierarchy' // NEW
    | 'kanban' 
    | 'myTasks'
    | 'weeklyPlanner'
    | 'forecast'
    // Tiempos
    | 'timeEntry' 
    | 'timesheet' 
    // Reportes / Análisis
    | 'featureTree' 
    | 'taskAnalysis'
    | 'profitability'
    // Futuro (Placeholders)
    | 'teamVelocity'
    | 'bugRadar'
    // Docs
    | 'docs';

interface UserProfile {
    displayName: string;
    avatar: string;
}

const App: React.FC = () => {
    // --- Auth State ---
    const [pat, setPat] = useState<string>('');
    const [orgName, setOrgName] = useState<string>('');
    const [projectName, setProjectName] = useState<string>('');
    const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);

    // --- Global Data State ---
    const [workItemsCache, setWorkItemsCache] = useState<Map<number, WorkItem[]>>(new Map());
    const [taskSummaries, setTaskSummaries] = useState<Map<number, TaskSummary>>(new Map());
    
    // --- Navigation & Selection State ---
    const [currentView, setCurrentView] = useState<View>('dashboard');
    const [navigationStack, setNavigationStack] = useState<NavigationLevel[]>([{ id: 0, title: 'Mis Proyectos (PBI)' }]);
    const [currentItemId, setCurrentItemId] = useState<number>(0);
    
    // --- Layout State ---
    const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);

    // --- Modal State ---
    const [selectedWorkItem, setSelectedWorkItem] = useState<WorkItem | null>(null);
    const [selectedItemLineas, setSelectedItemLineas] = useState<WorkItem[]>([]);
    const [comments, setComments] = useState<Comment[]>([]);
    const [isModalLoading, setIsModalLoading] = useState<boolean>(false);
    const [modalError, setModalError] = useState<string | null>(null);

    // --- View Specific States ---
    // Dashboard
    const [selectedPbis, setSelectedPbis] = useState<number[]>([]);
    const [dashboardDateRange, setDashboardDateRange] = useState({ startDate: '', endDate: '' });
    const [pbiSummaries, setPbiSummaries] = useState<Map<number, TaskSummary>>(new Map());
    const [isPbiSummariesLoading, setIsPbiSummariesLoading] = useState(false);
    const [dashboardSearchTerm, setDashboardSearchTerm] = useState('');
    const [dashboardFilters, setDashboardFilters] = useState<DashboardFilters>({ states: [], tags: [], areaPaths: [] });
    const [dashboardSort, setDashboardSort] = useState<DashboardSort>({ field: 'id', direction: 'desc' });
    const [includeCompleted, setIncludeCompleted] = useState(false);

    // WorkItemViewer / General Filters
    const [filters, setFilters] = useState<Filters>({ type: 'all', state: 'all', assignee: 'all', tag: 'all', areaPath: 'all' });
    
    // AllChildTasksViewer Filters
    const [childTaskFilters, setChildTaskFilters] = useState<ChildTaskFilters>({
        client: 'all',
        assignee: 'all',
        createdDateStart: '',
        createdDateEnd: '',
        targetDateStart: '',
        targetDateEnd: ''
    });

    // Task Analysis Filters
    const [analysisSelectedDevs, setAnalysisSelectedDevs] = useState<string[]>([]);
    const [analysisSelectedTag, setAnalysisSelectedTag] = useState<string | null>(null);


    const hasFetchedOnce = useMemo(() => workItemsCache.has(0), [workItemsCache]);
    const rootWorkItems = useMemo(() => workItemsCache.get(0) || [], [workItemsCache]);
    const currentWorkItems = useMemo(() => workItemsCache.get(currentItemId) || [], [workItemsCache, currentItemId]);

    // --- Helpers ---
    const resetFilters = useCallback(() => {
        setFilters({ type: 'all', state: 'all', assignee: 'all', tag: 'all', areaPath: 'all' });
    }, []);

    // --- API Actions ---
    const fetchInitialItems = useCallback(async (details: { pat: string, orgName: string, projectName: string, rememberMe: boolean }) => {
        const { pat: token, orgName: name, projectName: project, rememberMe } = details;
        
        if (rememberMe) {
            localStorage.setItem('azureDevOpsCreds', JSON.stringify({ pat: token, orgName: name, projectName: project }));
        } else {
            localStorage.removeItem('azureDevOpsCreds');
        }

        setIsLoading(true);
        setError(null);
        setPat(token);
        setOrgName(name);
        setProjectName(project);
        
        try {
            const orgUrl = `https://dev.azure.com/${name}`;
            const items = await getInitialWorkItems(token, orgUrl, project);

            try {
                const profile = await getUserProfile(token, name);
                setUserProfile(profile);
            } catch (profileError) {
                console.warn("No se pudo obtener el perfil del usuario:", profileError);
            }

            items.sort((a, b) => b.id - a.id);
            
            const newCache = new Map<number, WorkItem[]>();
            newCache.set(0, items);
            setWorkItemsCache(newCache);
            setCurrentItemId(0);
            setNavigationStack([{ id: 0, title: 'Mis Proyectos (PBI)' }]);
            resetFilters();
            setSelectedPbis([]);

        } catch (err) {
            setError(err instanceof Error ? err.message : 'Ocurrió un error desconocido.');
            setPat('');
            setUserProfile(null);
        } finally {
            setIsLoading(false);
        }
    }, [resetFilters]);

    useEffect(() => {
        const calculatePbiHours = async () => {
            if (!pat || !orgName || !projectName || selectedPbis.length === 0) {
                setPbiSummaries(new Map());
                return;
            }
            setIsPbiSummariesLoading(true);
            try {
                const orgUrl = `https://dev.azure.com/${orgName}`;
                const summaryPromises = selectedPbis.map(id => 
                    getDescendantHourSummary(pat, orgUrl, projectName, [id], dashboardDateRange)
                        .then(summary => ({ id, summary }))
                );
                const results = await Promise.all(summaryPromises);
                const newSummaries = new Map<number, TaskSummary>();
                results.forEach(({ id, summary }) => newSummaries.set(id, summary));
                setPbiSummaries(newSummaries);
            } catch (e) {
                console.error("Error calculating PBI summaries:", e);
            } finally {
                setIsPbiSummariesLoading(false);
            }
        };
        calculatePbiHours();
    }, [pat, orgName, projectName, selectedPbis, dashboardDateRange]);

    useEffect(() => {
        const savedData = localStorage.getItem('azureDevOpsCreds');
        if (savedData) {
            const { pat, orgName, projectName } = JSON.parse(savedData);
            if (pat && orgName && projectName) {
                setTimeout(() => fetchInitialItems({ pat, orgName, projectName, rememberMe: true }), 0);
            }
        }
    }, [fetchInitialItems]);

    // --- Handlers ---
    const handleShowDetails = useCallback(async (item: WorkItem) => {
        setSelectedWorkItem(item);
        setIsModalLoading(true);
        setModalError(null);
        setComments([]);
        setSelectedItemLineas([]);

        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            const fetchedComments = await getWorkItemComments(pat, orgUrl, projectName, item.id);
            setComments(fetchedComments);

            if (item.fields['System.WorkItemType'] === 'Task' || item.fields['System.WorkItemType'].toLowerCase() === 'linea') {
                 const lineas = await getDescendantLineas(pat, orgUrl, projectName, item.id);
                 setSelectedItemLineas(lineas);
            }
        } catch (err) {
            setModalError(err instanceof Error ? err.message : 'Error al cargar los detalles.');
        } finally {
            setIsModalLoading(false);
        }
    }, [pat, orgName, projectName]);

    const handleNavigateToChildren = useCallback(async (item: WorkItem) => {
        setIsLoading(true);
        setError(null);
        try {
            const childRelations = item.relations?.filter(rel => rel.rel === 'System.LinkTypes.Hierarchy-Forward') || [];
            if (childRelations.length > 0 && !workItemsCache.has(item.id)) {
                 const orgUrl = `https://dev.azure.com/${orgName}`;
                 const childIds = childRelations.map((rel) => parseInt(rel.url.split('/').pop()!, 10));
                 const childItems = await getWorkItemDetails(pat, orgUrl, childIds);
                 setWorkItemsCache(prev => new Map(prev).set(item.id, childItems));
            } else if (childRelations.length === 0) {
                setWorkItemsCache(prev => new Map(prev).set(item.id, []));
            }
           
            setNavigationStack(prev => [...prev, { id: item.id, title: item.fields['System.Title'] }]);
            setCurrentItemId(item.id);
            setCurrentView('dashboard'); 
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Error al cargar hijos.');
        } finally {
            setIsLoading(false);
        }
    }, [pat, orgName, workItemsCache]);

    const handleLogout = useCallback(() => {
        setPat('');
        setOrgName('');
        setProjectName('');
        localStorage.removeItem('azureDevOpsCreds');
        setWorkItemsCache(new Map());
        setUserProfile(null);
    }, []);

    const getTaskSummary = useCallback(async (taskId: number) => {
         const orgUrl = `https://dev.azure.com/${orgName}`;
         return getSingleTaskDescendantHourSummary(pat, orgUrl, projectName, taskId);
    }, [pat, orgName, projectName]);

    const toggleSidebar = () => {
        setIsSidebarOpen(!isSidebarOpen);
    };

    // --- Render Helpers ---
    const renderSidebarLink = (viewId: View, label: string, icon: React.ReactNode) => (
        <button
            onClick={() => {
                setCurrentView(viewId);
                // Optional: auto-close on mobile if we add mobile detection
            }}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-all duration-200 whitespace-nowrap ${
                currentView === viewId 
                ? 'bg-brand-primary text-white shadow-md' 
                : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
            }`}
        >
            <div className="flex-shrink-0">{icon}</div>
            <span className="font-medium text-sm transition-opacity duration-300 opacity-100">{label}</span>
        </button>
    );

    const renderModuleTitle = (title: string) => (
        <h3 className="px-4 mt-4 mb-2 text-xs font-bold text-gray-400 uppercase tracking-wider whitespace-nowrap overflow-hidden transition-all duration-300 opacity-100">
            {title}
        </h3>
    );

    if (!pat) {
        return <PatInput onSubmit={fetchInitialItems} isLoading={isLoading} error={error} />;
    }

    return (
        <div className="flex h-screen bg-light-bg dark:bg-dark-bg overflow-hidden">
            {/* Sidebar */}
            <aside 
                className={`
                    bg-light-card dark:bg-dark-card border-r border-gray-200 dark:border-gray-700 flex flex-col shadow-lg z-20
                    transition-all duration-300 ease-in-out overflow-hidden
                    ${isSidebarOpen ? 'w-64' : 'w-0 opacity-0 p-0 border-none'}
                `}
            >
                <div className="p-6 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3 min-w-[256px]">
                    <div className="w-8 h-8 bg-gradient-to-br from-brand-primary to-brand-secondary rounded-lg flex items-center justify-center text-white font-bold shadow-md flex-shrink-0">
                        D
                    </div>
                    <h1 className="font-bold text-xl text-gray-800 dark:text-white tracking-tight truncate">DevManager</h1>
                </div>
                
                <nav className="flex-1 overflow-y-auto py-4 space-y-1 min-w-[256px]">
                    
                    {renderModuleTitle("Mi Gestión")}
                    {renderSidebarLink('dashboard', 'Dashboard Proyectos', (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" /></svg>
                    ))}
                    {renderSidebarLink('hierarchy', 'Gestor Jerárquico', (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>
                    ))}
                     {renderSidebarLink('kanban', 'Tablero Kanban', (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2" /></svg>
                    ))}
                    {renderSidebarLink('myTasks', 'Lista de Tareas', (
                         <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
                    ))}
                     {renderSidebarLink('weeklyPlanner', 'Planificador Semanal', (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                    ))}
                     {renderSidebarLink('forecast', 'Proyección Fechas', (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>
                    ))}

                    {renderModuleTitle("Tiempos")}
                    {renderSidebarLink('timeEntry', 'Cargar Horas', (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    ))}
                    {renderSidebarLink('timesheet', 'Hoja de Tiempos', (
                         <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                    ))}

                    {renderModuleTitle("Análisis & Reportes")}
                    {renderSidebarLink('featureTree', 'Árbol de Proyectos', (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 11.5V14m0-2.5v-6a1.5 1.5 0 113 0m-3 6a1.5 1.5 0 00-3 0v2a7.5 7.5 0 0015 0v-5a1.5 1.5 0 00-3 0m-6-3V11m0-5.5v-1a1.5 1.5 0 013 0v1m0 0V11m0-5.5a1.5 1.5 0 013 0v3m0 0V11" /></svg>
                    ))}
                    {renderSidebarLink('taskAnalysis', 'Reporte de Tareas', (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
                    ))}
                     {renderSidebarLink('profitability', 'Calculadora Rentabilidad', (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    ))}

                    {renderModuleTitle("Extras / Futuro")}
                    {renderSidebarLink('teamVelocity', 'Velocidad de Equipo', (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
                    ))}
                    {renderSidebarLink('bugRadar', 'Radar de Bugs', (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                    ))}
                     {renderSidebarLink('docs', 'Docs OGMA Script', (
                         <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
                    ))}
                </nav>
                
                <div className="p-4 border-t border-gray-200 dark:border-gray-700 min-w-[256px]">
                    {userProfile && (
                        <div className="flex items-center gap-3 mb-4 px-2">
                             {userProfile.avatar ? (
                                <img src={userProfile.avatar} alt="User Avatar" className="w-8 h-8 rounded-full" />
                            ) : (
                                <div className="w-8 h-8 rounded-full bg-brand-primary text-white flex items-center justify-center font-bold">
                                    {userProfile.displayName.charAt(0)}
                                </div>
                            )}
                            <div className="overflow-hidden">
                                <p className="text-sm font-bold text-gray-700 dark:text-gray-200 truncate">{userProfile.displayName}</p>
                                <p className="text-xs text-gray-500 truncate">{orgName}</p>
                            </div>
                        </div>
                    )}
                    <button 
                        onClick={handleLogout}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors text-sm font-medium"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                        </svg>
                        Cerrar Sesión
                    </button>
                </div>
            </aside>

            {/* Main Content */}
            <main className="flex-1 flex flex-col overflow-hidden relative">
                <header className="h-16 bg-light-card dark:bg-dark-card border-b border-gray-200 dark:border-gray-700 flex items-center justify-between px-6 shadow-sm z-10">
                    <div className="flex items-center gap-4">
                        <button 
                            onClick={toggleSidebar}
                            className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300 transition-colors"
                            aria-label={isSidebarOpen ? "Cerrar menú" : "Abrir menú"}
                        >
                            {isSidebarOpen ? (
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
                                </svg>
                            ) : (
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                                </svg>
                            )}
                        </button>
                        <h2 className="text-lg font-semibold text-gray-800 dark:text-white">
                            {currentView === 'dashboard' && 'Dashboard de Proyectos'}
                            {currentView === 'hierarchy' && 'Gestor Jerárquico'}
                            {currentView === 'kanban' && 'Tablero Kanban'}
                            {currentView === 'myTasks' && 'Mis Tareas Asignadas'}
                            {currentView === 'weeklyPlanner' && 'Planificador Semanal'}
                            {currentView === 'forecast' && 'Proyección de Fechas'}
                            {currentView === 'timeEntry' && 'Cargar Horas'}
                            {currentView === 'timesheet' && 'Hoja de Tiempos'}
                            {currentView === 'featureTree' && 'Explorador de Jerarquía'}
                            {currentView === 'taskAnalysis' && 'Análisis de Tareas'}
                            {currentView === 'profitability' && 'Calculadora de Rentabilidad'}
                            {currentView === 'teamVelocity' && 'Velocidad de Equipo'}
                            {currentView === 'bugRadar' && 'Radar de Bugs'}
                            {currentView === 'docs' && 'Documentación Script'}
                        </h2>
                    </div>
                    <div className="flex items-center gap-2">
                        <div className="bg-blue-50 dark:bg-blue-900/30 px-3 py-1 rounded-full">
                             <span className="text-xs font-medium text-blue-700 dark:text-blue-200">
                                Proyecto: <b>{projectName}</b>
                             </span>
                        </div>
                    </div>
                </header>

                <div className="flex-1 overflow-auto p-6 bg-light-bg dark:bg-dark-bg transition-all duration-300">
                    {/* VIEW ROUTER */}
                    {currentView === 'dashboard' && (
                        <Dashboard 
                            workItems={rootWorkItems} 
                            selectedPbis={selectedPbis}
                            onSelectedPbisChange={setSelectedPbis}
                            dateRange={dashboardDateRange}
                            onDateChange={(k, v) => setDashboardDateRange(prev => ({ ...prev, [k]: v }))}
                            pbiSummaries={pbiSummaries}
                            isSummariesLoading={isPbiSummariesLoading}
                            onShowDetails={handleShowDetails}
                            onNavigateToChildren={handleNavigateToChildren}
                            dashboardSearchTerm={dashboardSearchTerm}
                            onDashboardSearchChange={setDashboardSearchTerm}
                            dashboardFilters={dashboardFilters}
                            onDashboardFilterChange={(k, v) => setDashboardFilters(prev => ({ ...prev, [k]: v }))}
                            dashboardSort={dashboardSort}
                            onDashboardSortChange={(f, d) => setDashboardSort({ field: f, direction: d })}
                            includeCompleted={includeCompleted}
                            onIncludeCompletedChange={setIncludeCompleted}
                            orgName={orgName}
                            projectName={projectName}
                        />
                    )}
                    
                    {currentView === 'hierarchy' && (
                        <HierarchyManagerView
                            pat={pat}
                            orgName={orgName}
                            projectName={projectName}
                            onShowDetails={handleShowDetails}
                        />
                    )}

                    {currentView === 'kanban' && (
                        <KanbanBoard
                            pat={pat}
                            orgName={orgName}
                            projectName={projectName}
                            rootWorkItems={rootWorkItems}
                            onShowDetails={handleShowDetails}
                        />
                    )}

                    {currentView === 'myTasks' && (
                        <AllChildTasksViewer
                            tasks={rootWorkItems.length > 0 ? [] : []} 
                            isLoading={isLoading}
                            filters={childTaskFilters}
                            onFilterChange={(k, v) => setChildTaskFilters(prev => ({ ...prev, [k]: v }))}
                            onShowDetails={handleShowDetails}
                            onNavigateToChildren={handleNavigateToChildren}
                            rootItems={rootWorkItems}
                            taskSummaries={taskSummaries}
                        />
                    )}

                    {currentView === 'timeEntry' && (
                        <TimeEntryView 
                            pat={pat} 
                            orgName={orgName} 
                            projectName={projectName} 
                        />
                    )}

                    {currentView === 'timesheet' && (
                        <TimesheetView 
                            pat={pat} 
                            orgName={orgName} 
                            projectName={projectName} 
                            onShowDetails={handleShowDetails}
                        />
                    )}

                    {currentView === 'featureTree' && (
                        <FeatureTreeView 
                            features={rootWorkItems} // Pass roots so user can select one
                            pat={pat} 
                            orgName={orgName} 
                            projectName={projectName}
                            onNavigateToItem={handleShowDetails}
                        />
                    )}

                    {currentView === 'weeklyPlanner' && (
                        <WeeklyPlannerView workItems={rootWorkItems} /> // Needs projects to plan
                    )}

                    {currentView === 'forecast' && (
                        <ProjectForecastView workItems={rootWorkItems} />
                    )}
                    
                    {currentView === 'profitability' && (
                        <ProfitabilityCalculatorView 
                            workItems={rootWorkItems} 
                            pat={pat} 
                            orgName={orgName} 
                            projectName={projectName} 
                        />
                    )}

                    {currentView === 'taskAnalysis' && (
                        <TaskAnalysisView
                            allItems={rootWorkItems}
                            isLoading={isLoading}
                            error={error}
                            selectedDevs={analysisSelectedDevs}
                            onSelectedDevsChange={setAnalysisSelectedDevs}
                            selectedTag={analysisSelectedTag}
                            onSelectedTagChange={setAnalysisSelectedTag}
                            onShowDetails={handleShowDetails}
                            onNavigateToChildren={handleNavigateToChildren}
                            getTaskSummary={getTaskSummary}
                            rootItems={rootWorkItems}
                        />
                    )}

                    {currentView === 'docs' && <OgmaScriptDocsView />}

                    {currentView === 'teamVelocity' && (
                        <ComingSoon 
                            title="Velocidad de Equipo" 
                            description="Visualiza la cantidad de puntos de historia o horas completadas por sprint para medir el rendimiento del equipo."
                        />
                    )}

                    {currentView === 'bugRadar' && (
                        <ComingSoon 
                            title="Radar de Bugs" 
                            description="Un mapa de calor interactivo para identificar qué áreas del proyecto están generando más incidencias."
                        />
                    )}
                </div>
            </main>

            {/* Modals */}
            {selectedWorkItem && (
                <WorkItemDetailModal 
                    item={selectedWorkItem} 
                    comments={comments}
                    lineas={selectedItemLineas}
                    isLoading={isModalLoading}
                    error={modalError}
                    onClose={() => setSelectedWorkItem(null)}
                    // NEW: Pass credentials down for adding comments/hours
                    pat={pat}
                    orgName={orgName}
                    projectName={projectName}
                />
            )}
        </div>
    );
};

export default App;
