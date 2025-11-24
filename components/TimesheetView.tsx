
import React, { useState, useEffect, useMemo } from 'react';
import { getUserWorkLogs, type UserWorkLog } from '../services/azureDevopsService';
import { type WorkItem } from '../types';
import { PieChart } from './PieChart';

interface TimesheetViewProps {
    pat: string;
    orgName: string;
    projectName: string;
    onShowDetails: (item: any) => void; 
}

// Utility to format YYYY-MM-DD
const toIsoDate = (date: Date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

const getStartOfWeek = (date: Date) => {
    const d = new Date(date);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Adjust when day is Sunday
    return new Date(d.setDate(diff));
};

const addDays = (date: Date, days: number) => {
    const result = new Date(date);
    result.setDate(result.getDate() + days);
    return result;
};

const formatDayLabel = (dateStr: string) => {
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' });
};

// Helper to get current date object shifted to GMT-3
const getNowGmt3 = (): Date => {
    const now = new Date();
    // 1. Get UTC time in milliseconds
    const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
    // 2. Subtract 3 hours for GMT-3
    return new Date(utc + (3600000 * -3));
};

// --- Improved Radial Progress Component ---
const RadialProgress: React.FC<{ hours: number; target?: number }> = ({ hours, target = 8 }) => {
    const size = 54;
    const strokeWidth = 4;
    const center = size / 2;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const percentage = Math.min(hours / target, 1);
    const offset = circumference - (percentage * circumference);
    
    const isTargetMet = hours >= target;
    const strokeColor = isTargetMet ? 'text-emerald-500' : 'text-blue-500';
    const textColor = isTargetMet ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-700 dark:text-gray-200';

    return (
        <div className="relative flex flex-col items-center justify-center" style={{ width: size, height: size }}>
             <svg className="w-full h-full transform -rotate-90">
                <circle
                    className="text-gray-200 dark:text-gray-700"
                    stroke="currentColor"
                    strokeWidth={strokeWidth}
                    fill="transparent"
                    r={radius}
                    cx={center}
                    cy={center}
                />
                <circle
                    className={`${strokeColor} transition-all duration-1000`}
                    stroke="currentColor"
                    strokeWidth={strokeWidth}
                    strokeDasharray={circumference}
                    strokeDashoffset={offset}
                    strokeLinecap="round"
                    fill="transparent"
                    r={radius}
                    cx={center}
                    cy={center}
                />
            </svg>
            <span className={`absolute text-sm font-bold ${textColor}`}>{Number(hours.toFixed(1))}</span>
        </div>
    );
};

export const TimesheetView: React.FC<TimesheetViewProps> = ({ pat, orgName, projectName, onShowDetails }) => {
    // Initialize with GMT-3 date so "Today" is correct based on GMT-3
    const [currentDate, setCurrentDate] = useState(getNowGmt3());
    const [logs, setLogs] = useState<UserWorkLog[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const weekStart = useMemo(() => getStartOfWeek(currentDate), [currentDate]);
    const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);

    useEffect(() => {
        const fetchData = async () => {
            setIsLoading(true);
            setError(null);
            try {
                const orgUrl = `https://dev.azure.com/${orgName}`;
                const fetchedLogs = await getUserWorkLogs(
                    pat, 
                    orgUrl, 
                    projectName, 
                    toIsoDate(weekStart), 
                    toIsoDate(weekEnd)
                );
                setLogs(fetchedLogs);
            } catch (e) {
                setError(e instanceof Error ? e.message : "Error al cargar el historial.");
            } finally {
                setIsLoading(false);
            }
        };

        fetchData();
    }, [weekStart, weekEnd, pat, orgName, projectName]);

    // Data processing with Hierarchical Grouping: Date -> Root (Project) -> PBI (Week) -> Tasks
    const weekData = useMemo(() => {
        type TaskGroup = {
            item: WorkItem;
            hours: number;
            count: number;
        };

        type PbiGroup = {
            item: WorkItem;
            tasks: Map<number, TaskGroup>;
        };

        type RootGroup = {
            item: WorkItem | null;
            pbis: Map<number, PbiGroup>;
        };

        type DayData = {
            date: string;
            totalHours: number;
            roots: Map<number, RootGroup>;
        };

        const days: DayData[] = [];

        // Initialize 7 days
        for (let i = 0; i < 7; i++) {
            days.push({
                date: toIsoDate(addDays(weekStart, i)),
                totalHours: 0,
                roots: new Map()
            });
        }

        logs.forEach(log => {
            const hours = (log.linea.fields['Custom.Horas'] as number) || 0;
            // STRICT FILTER: Skip if no hours, or missing hierarchy (no parent task or no project)
            if (hours <= 0 || !log.parent || !log.project) return;

            const dateStr = (log.linea.fields['Custom.Fechalinea'] as string).split('T')[0];
            const dayObj = days.find(d => d.date === dateStr);
            
            if (dayObj) {
                dayObj.totalHours += hours;

                // 1. Group by Root (Project)
                // If no root exists (orphan PBI), we use 0 as key and null as item, or handle it gracefully.
                // The service usually guarantees structure, but fallback to 0.
                const rootId = log.root ? log.root.id : 0;
                
                if (!dayObj.roots.has(rootId)) {
                    dayObj.roots.set(rootId, { item: log.root, pbis: new Map() });
                }
                const rootGroup = dayObj.roots.get(rootId)!;

                // 2. Group by PBI (Week)
                const pbiId = log.project.id;
                if (!rootGroup.pbis.has(pbiId)) {
                    rootGroup.pbis.set(pbiId, { item: log.project, tasks: new Map() });
                }
                const pbiGroup = rootGroup.pbis.get(pbiId)!;

                // 3. Group by Task
                const taskId = log.parent.id;
                if (!pbiGroup.tasks.has(taskId)) {
                    pbiGroup.tasks.set(taskId, { item: log.parent, hours: 0, count: 0 });
                }
                const taskEntry = pbiGroup.tasks.get(taskId)!;
                
                taskEntry.hours += hours;
                taskEntry.count += 1;
            }
        });

        // Convert Maps to Arrays for rendering
        return days.map(day => ({
            ...day,
            roots: Array.from(day.roots.values()).map(r => ({
                ...r,
                pbis: Array.from(r.pbis.values()).map(p => ({
                    ...p,
                    tasks: Array.from(p.tasks.values())
                }))
            }))
        }));
    }, [logs, weekStart]);

    const weeklyTotal = weekData.reduce((sum, day) => sum + day.totalHours, 0);
    const dailyAverage = weeklyTotal / 5; 

    // Chart Data: Group by "Project" (Root Level)
    // CHANGED: Now aggregates by Root Feature / Epic name instead of Task name.
    const distributionData = useMemo(() => {
        const distribution = new Map<string, number>();
        
        logs.forEach(log => {
            const hours = (log.linea.fields['Custom.Horas'] as number) || 0;
            if (hours <= 0) return;

            // Priority: Root (Project/Feature) -> Project (Semana/PBI) -> Fallback
            let label = 'Sin Asignar';
            
            if (log.root) {
                label = log.root.fields['System.Title'];
            } else if (log.project) {
                label = log.project.fields['System.Title'];
            }

            distribution.set(label, (distribution.get(label) || 0) + hours);
        });

        const colors = ['#3B82F6', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#6366F1', '#14B8A6'];
        
        return Array.from(distribution.entries())
            .map(([label, value], index) => ({
                label,
                value,
                color: colors[index % colors.length]
            }))
            .sort((a, b) => b.value - a.value);
    }, [logs]);

    const handleNavWeek = (direction: number) => {
        setCurrentDate(prev => addDays(prev, direction * 7));
    };

    const handleToday = () => {
        setCurrentDate(getNowGmt3());
    };

    return (
        <div className="space-y-6 animate-fade-in pb-10">
            {/* Header Controls */}
            <div className="flex flex-col sm:flex-row justify-between items-center bg-light-card dark:bg-dark-card p-4 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700">
                <h2 className="text-xl font-bold text-gray-800 dark:text-gray-100 mb-4 sm:mb-0 flex items-center gap-2">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 text-brand-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    Control de Horas
                </h2>
                <div className="flex items-center gap-4 bg-light-bg dark:bg-dark-bg p-1 rounded-lg border border-gray-200 dark:border-gray-600">
                    <button onClick={() => handleNavWeek(-1)} className="p-2 rounded-md hover:bg-white dark:hover:bg-gray-700 shadow-sm transition-all" aria-label="Semana anterior">
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                        </svg>
                    </button>
                    <div className="text-center min-w-[160px]">
                        <p className="text-sm font-bold text-gray-700 dark:text-gray-300">
                            {weekStart.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })} - {weekEnd.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}
                        </p>
                        <button onClick={handleToday} className="text-[10px] uppercase tracking-wider font-bold text-brand-primary hover:underline">Semana Actual (GMT-3)</button>
                    </div>
                    <button onClick={() => handleNavWeek(1)} className="p-2 rounded-md hover:bg-white dark:hover:bg-gray-700 shadow-sm transition-all" aria-label="Semana siguiente">
                         <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                    </button>
                </div>
            </div>

            {isLoading && (
                <div className="flex justify-center py-20">
                     <svg className="animate-spin h-10 w-10 text-brand-primary" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                </div>
            )}

            {!isLoading && (
                <>
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                        {/* Metrics */}
                        <div className="lg:col-span-1 flex flex-col gap-4">
                             <div className="bg-light-card dark:bg-dark-card p-6 rounded-lg shadow-md flex-1 flex flex-col justify-center items-center relative overflow-hidden border border-gray-200 dark:border-gray-700">
                                <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-brand-primary to-brand-secondary"></div>
                                <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Total Semanal</p>
                                <div className="flex items-baseline">
                                     <p className={`text-5xl font-black tracking-tight ${weeklyTotal >= 40 ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-800 dark:text-gray-100'}`}>
                                        {Number(weeklyTotal.toFixed(2))}
                                    </p>
                                    <span className="text-2xl font-medium text-gray-400 ml-1">h</span>
                                </div>
                                <div className="mt-3 flex items-center gap-2 bg-gray-100 dark:bg-gray-800 px-3 py-1 rounded-full">
                                    <span className="w-2 h-2 rounded-full bg-gray-400"></span>
                                    <p className="text-xs text-gray-500 dark:text-gray-400 font-medium">Meta: 40h</p>
                                </div>
                            </div>
                            <div className="bg-light-card dark:bg-dark-card p-6 rounded-lg shadow-md flex-1 flex flex-col justify-center items-center border border-gray-200 dark:border-gray-700">
                                <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Promedio Diario</p>
                                <div className="flex items-baseline">
                                    <p className="text-4xl font-bold text-brand-primary">
                                        {dailyAverage.toFixed(1)}
                                    </p>
                                    <span className="text-lg font-medium text-gray-400 ml-1">h</span>
                                </div>
                            </div>
                        </div>

                        {/* Distribution Chart */}
                        <div className="lg:col-span-2 bg-light-card dark:bg-dark-card p-6 rounded-lg shadow-md flex flex-col border border-gray-200 dark:border-gray-700">
                            <h3 className="text-md font-bold text-gray-700 dark:text-gray-200 mb-4 pb-2 border-b border-gray-100 dark:border-gray-700">
                                Distribución por Proyecto Principal
                            </h3>
                            <div className="flex-1 min-h-[200px]">
                                {distributionData.length > 0 ? (
                                    <PieChart data={distributionData} size={220} />
                                ) : (
                                    <div className="h-full flex flex-col items-center justify-center text-gray-400">
                                        <span className="text-sm italic">No hay horas válidas registradas esta semana</span>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Daily Breakdown List */}
                    <div className="space-y-4">
                        <h3 className="text-lg font-bold text-gray-700 dark:text-gray-200 pl-1 flex items-center gap-2">
                            Detalle Diario
                        </h3>
                        {weekData.map((day, index) => {
                            const isWeekend = index >= 5;
                            if (isWeekend && day.totalHours === 0) return null;

                            // Compare against GMT-3 Today
                            const todayGmt3Str = getNowGmt3().toISOString().split('T')[0];
                            const isToday = todayGmt3Str === day.date;

                            return (
                                <div 
                                    key={day.date} 
                                    className={`bg-light-card dark:bg-dark-card rounded-xl shadow-sm overflow-hidden transition-all hover:shadow-md border ${isToday ? 'ring-2 ring-brand-primary/50 border-brand-primary' : 'border-gray-200 dark:border-gray-700'}`}
                                >
                                    <div className="flex flex-col sm:flex-row">
                                        {/* Left Side: Date & Radial Status */}
                                        <div className="sm:w-48 bg-gray-50 dark:bg-gray-800/40 p-5 flex sm:flex-col items-center justify-between sm:justify-center sm:text-center border-b sm:border-b-0 sm:border-r border-gray-200 dark:border-gray-700">
                                            <div className="mb-0 sm:mb-4 text-left sm:text-center">
                                                <h4 className={`text-lg font-bold capitalize leading-none ${isToday ? 'text-brand-primary' : 'text-gray-700 dark:text-gray-200'}`}>
                                                    {formatDayLabel(day.date).split(',')[0]}
                                                </h4>
                                                <p className="text-xs text-gray-500 dark:text-gray-400 capitalize mt-1">
                                                     {formatDayLabel(day.date).split(',')[1]}
                                                </p>
                                            </div>
                                            
                                            <div className="flex-shrink-0">
                                                <RadialProgress hours={day.totalHours} />
                                            </div>
                                        </div>

                                        {/* Right Side: Hierarchical List */}
                                        <div className="flex-1 p-4">
                                            {day.roots.length === 0 ? (
                                                <div className="h-full flex items-center justify-center sm:justify-start text-gray-400 text-sm italic pl-2">
                                                    Sin actividad registrada
                                                </div>
                                            ) : (
                                                <div className="space-y-4">
                                                    {day.roots.map((rootGroup) => (
                                                        <div key={rootGroup.item ? rootGroup.item.id : 'no-root'} className="space-y-3">
                                                            
                                                            {/* LEVEL 1: PROYECTO (Feature/Epic/Root) */}
                                                            {rootGroup.item && (
                                                                <div className="flex items-center gap-2 pb-1 border-b border-gray-100 dark:border-gray-700/30 border-dashed">
                                                                    <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300">
                                                                        Proyecto
                                                                    </span>
                                                                    <span className="text-xs font-bold text-violet-700 dark:text-violet-300 truncate" title={rootGroup.item.fields['System.Title']}>
                                                                        {rootGroup.item.fields['System.Title']}
                                                                    </span>
                                                                </div>
                                                            )}

                                                            {/* LEVEL 2: SEMANA (PBI) */}
                                                            {rootGroup.pbis.map(pbiGroup => (
                                                                <div key={pbiGroup.item.id} className="ml-2 pl-3 border-l-2 border-gray-100 dark:border-gray-700/50">
                                                                    
                                                                    {/* PBI Header */}
                                                                    <div className="flex items-center gap-2 mb-2">
                                                                        <span className="text-[10px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                                                                            Semana
                                                                        </span>
                                                                        <span className="text-sm font-bold text-blue-700 dark:text-blue-300 truncate" title={pbiGroup.item.fields['System.Title']}>
                                                                            {pbiGroup.item.fields['System.Title']}
                                                                        </span>
                                                                    </div>

                                                                    {/* LEVEL 3: TAREAS (Tasks List) */}
                                                                    <div className="flex flex-col gap-2 mt-2">
                                                                        {pbiGroup.tasks.map(taskEntry => (
                                                                            <div 
                                                                                key={taskEntry.item.id}
                                                                                onClick={() => onShowDetails(taskEntry.item)}
                                                                                className="group flex justify-between items-center p-2 bg-white dark:bg-gray-800/30 rounded-lg hover:shadow-sm border border-gray-100 dark:border-gray-700/50 transition-all cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800"
                                                                            >
                                                                                <div className="flex flex-col overflow-hidden">
                                                                                    <p className="text-sm text-gray-800 dark:text-gray-100 font-medium truncate" title={taskEntry.item.fields['System.Title']}>
                                                                                         Tarea #{taskEntry.item.id} - {taskEntry.item.fields['System.Title']}
                                                                                    </p>
                                                                                    <p className="text-xs text-gray-400">
                                                                                        ({taskEntry.count}) registros
                                                                                    </p>
                                                                                </div>
                                                                                <span className="ml-4 text-sm font-bold text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-700 px-2 py-0.5 rounded">
                                                                                    {Number(taskEntry.hours.toFixed(2))}h
                                                                                </span>
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </>
            )}
        </div>
    );
};
